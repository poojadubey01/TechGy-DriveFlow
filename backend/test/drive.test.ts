import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { analyzePhotos } from '../src/services/sync.js';
import { call, FakePhotoAi, makeApp, newUser, type TestApp, withDrive } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => t.close());

describe('connecting Google Drive', () => {
  it('walks through connect → choose folder → sync', async () => {
    const { token, email } = await newUser(t);
    expect((await call(t.app, 'GET', '/drive', { token })).body).toEqual({ connected: false, account: null, folder: null, lastSync: null, provider: null });

    const early = await call(t.app, 'GET', '/drive/folders', { token });
    expect(early.status).toBe(400);
    expect(early.body.error.code).toBe('drive_not_connected');

    const connected = await call(t.app, 'POST', '/drive/connect', { token, body: { mock: true } });
    expect(connected.body).toMatchObject({ connected: true, account: email, folder: null, provider: 'mock' });

    const folders = await call(t.app, 'GET', '/drive/folders', { token });
    expect(folders.status).toBe(200);
    const projects = folders.body.folders.find((f: { name: string }) => f.name === 'Projects');
    expect(projects).toMatchObject({ id: 'mock-projects', clientFolders: 4, recommended: true });
    expect(folders.body.folders.find((f: { name: string }) => f.name === 'Marketing').recommended).toBe(false);

    expect((await call(t.app, 'POST', '/drive/sync', { token })).body.error.code).toBe('drive_folder_missing');
    expect((await call(t.app, 'POST', '/drive/folder', { token, body: { folderId: 'nope' } })).status).toBe(404);
    const chosen = await call(t.app, 'POST', '/drive/folder', { token, body: { folderId: 'mock-projects' } });
    expect(chosen.body.folder).toEqual({ id: 'mock-projects', name: 'Projects' });

    const sync = await call(t.app, 'POST', '/drive/sync', { token });
    expect(sync.status).toBe(200);
    expect(sync.body.result).toEqual({ clients: 4, photos: 28, newPhotos: 28 });
    expect(sync.body.drive.lastSync).toBeTruthy();

    // The first import isn't "new photos" news.
    const notes = await call(t.app, 'GET', '/notifications', { token });
    expect(notes.body.items.filter((n: { kind: string }) => n.kind === 'photos')).toHaveLength(0);
  });

  it('refuses the mock Drive when development stand-ins are off', async () => {
    const prod = await makeApp({ DEV_MOCKS: false });
    try {
      // With mocks off there is no dev Google or sample Drive, but email sign-up still works.
      const { token } = await newUser(prod);
      const res = await call(prod.app, 'POST', '/drive/connect', { token, body: { mock: true } });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('mock_disabled');
      const google = await call(prod.app, 'POST', '/auth/google', { body: { idToken: 'dev:x@example.com:X' } });
      expect(google.status).toBe(400);
      expect(google.body.error.code).toBe('google_not_configured');
    } finally {
      await prod.close();
    }
  });

  it('connects real Drive with the app’s server auth code (no redirect URI)', async () => {
    const real = await makeApp({ GOOGLE_OAUTH_CLIENT_ID: 'web.apps.googleusercontent.com', GOOGLE_OAUTH_CLIENT_SECRET: 'secret' });
    const sent: URLSearchParams[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: { body?: URLSearchParams }) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        sent.push(new URLSearchParams(init?.body));
        return Response.json({ access_token: 'at', expires_in: 3600, refresh_token: 'rt', scope: 'openid https://www.googleapis.com/auth/drive.readonly' });
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/about')) return Response.json({ user: { emailAddress: 'Agent@Gmail.com' } });
      throw new Error(`Unexpected fetch ${url}`);
    });
    try {
      const { token } = await newUser(real);
      const res = await call(real.app, 'POST', '/drive/connect', { token, body: { code: '4/server-auth-code' } });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ connected: true, account: 'agent@gmail.com', provider: 'google', folder: null });
      expect(Object.fromEntries(sent[0]!)).toEqual({
        client_id: 'web.apps.googleusercontent.com',
        client_secret: 'secret',
        grant_type: 'authorization_code',
        code: '4/server-auth-code',
        redirect_uri: '',
      });
    } finally {
      vi.unstubAllGlobals();
      await real.close();
    }
  });

  it('disconnects Drive', async () => {
    const { token } = await newUser(t);
    await withDrive(t, token);
    expect((await call(t.app, 'DELETE', '/drive', { token })).status).toBe(204);
    expect((await call(t.app, 'GET', '/drive', { token })).body.connected).toBe(false);
  });
});

describe('clients and photos', () => {
  let token: string;
  let highrize: string;

  beforeAll(async () => {
    token = (await newUser(t)).token;
    highrize = (await withDrive(t, token)).byName('Highrize Villas').id;
  });

  it('lists clients from the Drive sub-folders with counts and an exterior cover', async () => {
    const res = await call(t.app, 'GET', '/clients', { token });
    expect(res.body.clients.map((c: { name: string }) => c.name)).toEqual(['Highrize Villas', 'Other Side Villas', 'Reliance Elysium', 'Vijetha Vaibhogam']);
    const h = res.body.clients[0];
    expect(h).toMatchObject({ name: 'Highrize Villas', meta: 'Luxury villas', photos: 7, decks: 0 });
    expect(h.cover).toMatchObject({ name: 'highrize.jpg', kind: 'exterior' });
    expect(h.cover.url).toMatch(new RegExp(`^/photos/${h.cover.id}/image\\?exp=\\d+&sig=[\\w-]+$`));
  });

  it('labels photos by what they show', async () => {
    const res = await call(t.app, 'GET', `/clients/${highrize}`, { token });
    const kinds = Object.fromEntries(res.body.photos.map((p: { name: string; kind: string }) => [p.name, p.kind]));
    expect(kinds).toEqual({
      'highrize.jpg': 'exterior',
      'highrize-living.jpg': 'interior',
      'highrize-dining.jpg': 'interior',
      'highrize-suite.jpg': 'interior',
      'highrize-kitchen.jpg': 'interior',
      'villas-night.jpg': 'night',
      'vijetha-pool.jpg': 'exterior',
    });
  });

  it('proposes photos for the chat’s “which photos?” answers, never mixing kinds', async () => {
    const pick = async (choice: string) => (await call(t.app, 'POST', `/clients/${highrize}/pick-photos`, { token, body: { choice } })).body;
    const names = (body: { photos: { name: string }[] }) => body.photos.map((p) => p.name);

    const interiors = await pick('Interiors');
    expect(names(interiors)).toEqual(['highrize-living.jpg', 'highrize-dining.jpg', 'highrize-suite.jpg', 'highrize-kitchen.jpg']);
    expect(interiors.note).toBeNull();

    // Every outside view (the night shot too), daytime first. No interiors.
    const exteriors = await pick('Exteriors');
    expect(names(exteriors)).toEqual(['highrize.jpg', 'vijetha-pool.jpg', 'villas-night.jpg']);
    expect(exteriors.note).toBeNull();
    expect(exteriors.photos[1]).toMatchObject({ scene: 'exterior', night: false, subject: 'swimming pool', analysis: 'rules' });

    const night = await pick('evening shots');
    expect(names(night)).toEqual(['villas-night.jpg']);
    expect(night.note).toBe('I found only 1 matching photo, so the slides will repeat it.');

    expect(names(await pick('the pool'))).toEqual(['vijetha-pool.jpg']);

    const vague = await pick('something nice');
    expect(vague.photos).toHaveLength(7);
    expect(vague.note).toMatch(/couldn’t match/);
  });

  it('keeps a kind set by hand for picking, until it is cleared', async () => {
    const suite = (await call(t.app, 'GET', `/clients/${highrize}`, { token })).body.photos.find((p: { name: string }) => p.name === 'highrize-suite.jpg');
    // The suite's photo is really its balcony view: marked as an exterior, it joins the exteriors.
    expect((await call(t.app, 'PATCH', `/photos/${suite.id}`, { token, body: { kind: 'exterior' } })).body).toMatchObject({ kind: 'exterior', scene: 'exterior', night: false });
    await call(t.app, 'POST', '/drive/sync', { token });
    const exteriors = (await call(t.app, 'POST', `/clients/${highrize}/pick-photos`, { token, body: { choice: 'Exteriors' } })).body.photos;
    expect(exteriors.map((p: { name: string }) => p.name)).toContain('highrize-suite.jpg');
    // Cleared: back to automatic, and the next sync labels it from its name again.
    await call(t.app, 'PATCH', `/photos/${suite.id}`, { token, body: { kind: null } });
    await call(t.app, 'POST', '/drive/sync', { token });
    const again = (await call(t.app, 'GET', `/clients/${highrize}`, { token })).body.photos.find((p: { name: string }) => p.name === 'highrize-suite.jpg');
    expect(again).toMatchObject({ kind: 'interior', scene: 'interior', subject: 'bedroom', analysis: 'rules' });
  });

  it('serves photo bytes through its signed URL, or to the owner with no signature', async () => {
    const [photo, other] = (await call(t.app, 'GET', `/clients/${highrize}`, { token })).body.photos;
    // The signed URL works on its own (image views, <img> tags, the PDF).
    const img = await call(t.app, 'GET', photo.url);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
    expect(img.raw.subarray(0, 2).toString('hex')).toBe('ffd8'); // JPEG magic bytes

    const bare = `/photos/${photo.id}/image`;
    const stranger = (await newUser(t)).token;
    expect((await call(t.app, 'GET', bare, { token })).status).toBe(200);
    expect((await call(t.app, 'GET', bare, { token: stranger })).status).toBe(404);
    expect((await call(t.app, 'GET', bare)).status).toBe(401);
    expect((await call(t.app, 'GET', `/clients/${highrize}`, { token: stranger })).status).toBe(404);

    // A signature only opens its own photo, can't be edited and expires.
    const query = photo.url.split('?')[1];
    expect((await call(t.app, 'GET', `/photos/${other.id}/image?${query}`)).status).toBe(401);
    expect((await call(t.app, 'GET', photo.url.replace(/sig=./, 'sig=x'))).status).toBe(401);
    const past = Math.floor(Date.now() / 1000) - 60;
    expect((await call(t.app, 'GET', photo.url.replace(/exp=\d+/, `exp=${past}`))).status).toBe(401);
  });

  it('serves photos resized, made once and reused', async () => {
    const [photo] = (await call(t.app, 'GET', `/clients/${highrize}`, { token })).body.photos;
    // The sync already prepared every size in the background: no Drive download from here on.
    await t.app.ctx.photoSizes.settled();
    const download = vi.spyOn(t.mockDrive, 'download');
    // The sample photos are 1400 px wide: the default size (1600) never enlarges them.
    const full = await call(t.app, 'GET', photo.url);
    expect(full.status).toBe(200);
    expect(full.headers['content-type']).toBe('image/jpeg');
    expect((await sharp(full.raw).metadata()).width).toBe(1400);
    // ?w= picks the next size up; the thumbnail is a fraction of the bytes.
    const thumb = await call(t.app, 'GET', `${photo.url}&w=300`);
    expect(thumb.status).toBe(200);
    const meta = await sharp(thumb.raw).metadata();
    expect(meta.width).toBe(320);
    expect(meta.format).toBe('jpeg');
    expect(thumb.raw.length).toBeLessThan(full.raw.length / 4);
    // Asking again is served from the same files.
    expect((await call(t.app, 'GET', `${photo.url}&w=300`)).raw.equals(thumb.raw)).toBe(true);
    expect((await call(t.app, 'GET', photo.url)).raw.equals(full.raw)).toBe(true);
    expect(download).not.toHaveBeenCalled();
    expect((await call(t.app, 'GET', `${photo.url}&w=abc`)).status).toBe(400);
    download.mockRestore();
  });

  it('keeps a kind fixed by hand across syncs', async () => {
    const photo = (await call(t.app, 'GET', `/clients/${highrize}`, { token })).body.photos.find((p: { name: string }) => p.name === 'vijetha-pool.jpg');
    const fixed = await call(t.app, 'PATCH', `/photos/${photo.id}`, { token, body: { kind: 'night' } });
    expect(fixed.body.kind).toBe('night');
    expect((await call(t.app, 'PATCH', `/photos/${photo.id}`, { token, body: { kind: 'garage' } })).status).toBe(400);
    await call(t.app, 'POST', '/drive/sync', { token });
    const after = (await call(t.app, 'GET', `/clients/${highrize}`, { token })).body.photos.find((p: { name: string }) => p.name === 'vijetha-pool.jpg');
    expect(after.kind).toBe('night');
  });

  it('edits a client’s description', async () => {
    const res = await call(t.app, 'PATCH', `/clients/${highrize}`, { token, body: { meta: 'Sea-facing villas' } });
    expect(res.body.meta).toBe('Sea-facing villas');
  });

  it('picks up new and deleted Drive photos, with a notification when turned on', async () => {
    await call(t.app, 'PATCH', '/me/settings', { token, body: { notifyPhotos: true } });
    const added = t.mockDrive.addImage('mock-elysium', 'elysium-terrace-view.jpg');
    const sync = await call(t.app, 'POST', '/drive/sync', { token });
    expect(sync.body.result.newPhotos).toBe(1);

    const notes = (await call(t.app, 'GET', '/notifications', { token })).body.items;
    const photosNote = notes.find((n: { kind: string }) => n.kind === 'photos');
    expect(photosNote).toMatchObject({ title: '1 new photo in Google Drive', body: 'Added to Projects / Reliance Elysium', read: false });
    expect(photosNote.target.pathname).toBe('/client/[id]');

    const elysium = (await call(t.app, 'GET', '/clients', { token })).body.clients.find((c: { name: string }) => c.name === 'Reliance Elysium');
    expect(elysium.photos).toBe(8);

    t.mockDrive.removeImage(added);
    await call(t.app, 'POST', '/drive/sync', { token });
    const after = (await call(t.app, 'GET', '/clients', { token })).body.clients.find((c: { name: string }) => c.name === 'Reliance Elysium');
    expect(after.photos).toBe(7);
  });
});

describe('background sync', () => {
  it('re-syncs folders that are due, picks up new photos and notifies', async () => {
    const { syncDue } = await import('../src/services/autosync.js');
    const { driveConnections } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    const u = await newUser(t);
    await withDrive(t, u.token);
    await call(t.app, 'PATCH', '/me/settings', { token: u.token, body: { notifyPhotos: true } });

    // Just synced: nothing is due yet.
    const fresh = await syncDue(t.app.ctx, 30);
    expect(fresh.synced).toBe(0);

    // An hour later, with a new photo in Drive, the background sync picks it up.
    const hourAgo = new Date(Date.now() - 60 * 60_000);
    await t.app.ctx.db.update(driveConnections).set({ lastSyncAt: hourAgo }).where(eq(driveConnections.userId, u.user.id));
    const added = t.mockDrive.addImage('mock-vijetha', 'vijetha-garden-view.jpg');
    const due = await syncDue(t.app.ctx, 30);
    expect(due.synced).toBeGreaterThanOrEqual(1);
    const note = (await call(t.app, 'GET', '/notifications', { token: u.token })).body.items.find((n: { kind: string }) => n.kind === 'photos');
    expect(note).toMatchObject({ title: '1 new photo in Google Drive', body: 'Added to Projects / Vijetha Vaibhogam' });
    expect((await call(t.app, 'GET', '/drive', { token: u.token })).body.lastSync).not.toBe(hourAgo.toISOString());
    t.mockDrive.removeImage(added);
  });
});

describe('photo analysis with Claude', () => {
  let a: TestApp;
  let ai: FakePhotoAi;
  let token: string;
  let highrize: string;
  const photosOf = async (clientId: string) =>
    Object.fromEntries(((await call(a.app, 'GET', `/clients/${clientId}`, { token })).body.photos as { name: string }[]).map((p) => [p.name, p])) as Record<string, any>;
  const pick = async (choice: string) => (await call(a.app, 'POST', `/clients/${highrize}/pick-photos`, { token, body: { choice } })).body;
  const names = (body: { photos: { name: string }[] }) => body.photos.map((p) => p.name);

  beforeAll(async () => {
    // Claude sees what the file names don't say: the "suite" photo is its terrace, and the
    // "villas-night" shot is the lobby lit up at night.
    ai = new FakePhotoAi(
      {
        'highrize-suite.jpg': { scene: 'exterior', night: false, subject: 'terrace', caption: 'Terrace with lounge chairs', tags: ['terrace', 'view'] },
        'villas-night.jpg': { scene: 'interior', night: true, subject: 'lobby', caption: 'The lobby lit up at night', tags: ['lobby'] },
        'vijetha-pool.jpg': { scene: 'exterior', night: false, subject: 'swimming pool', caption: 'Pool with sun loungers', tags: ['pool', 'water'] },
      },
      new Set(['highrize-kitchen.jpg']),
    );
    a = await makeApp({}, { photoAi: ai });
    const u = await newUser(a);
    token = u.token;
    highrize = (await withDrive(a, token)).byName('Highrize Villas').id;
    // The sync started the analysis in the background: this waits for that run.
    await analyzePhotos(a.app.ctx, u.user.id, a.mockDrive);
  });
  afterAll(async () => a.close());

  it('labels every photo by looking at it', async () => {
    // Every photo of every client, except the copies of the one that fails.
    const all = await Promise.all(((await call(a.app, 'GET', '/clients', { token })).body.clients as { id: string }[]).map((c) => photosOf(c.id)));
    const names = all.flatMap((byName) => Object.keys(byName));
    expect(names).toHaveLength(28);
    expect(ai.analyzed).toHaveLength(names.filter((n) => n !== 'highrize-kitchen.jpg').length);
    expect(ai.analyzed).not.toContain('highrize-kitchen.jpg');
    const p = await photosOf(highrize);
    expect(p['highrize-suite.jpg']).toMatchObject({ kind: 'exterior', scene: 'exterior', night: false, subject: 'terrace', caption: 'Terrace with lounge chairs', tags: ['terrace', 'view'], analysis: 'ai' });
    expect(p['villas-night.jpg']).toMatchObject({ kind: 'night', scene: 'interior', night: true, subject: 'lobby', analysis: 'ai' });
    // A photo Claude couldn't label keeps its file-name labels.
    expect(p['highrize-kitchen.jpg']).toMatchObject({ kind: 'interior', scene: 'interior', subject: 'kitchen', analysis: 'rules' });
  });

  it('tells Claude the project and what its notes files say about each photo', () => {
    const about = (client: string, name: string) => ai.contexts.find((c) => c.name === name && c.context?.startsWith(`Project: ${client}`))?.context;
    expect(about('Highrize Villas', 'highrize-suite.jpg')).toBe(
      'Project: Highrize Villas (Luxury villas)\nThe agent’s notes about this file:\n- highrize-suite.jpg: master suite on the first floor, with a walk-in wardrobe.',
    );
    // The same file in another client's folder: that client's notes don't mention it.
    expect(about('Other Side Villas', 'highrize-suite.jpg')).toBe('Project: Other Side Villas (Gated community)');
  });

  it('picks by what Claude saw: Exteriors are only outside views', async () => {
    expect(names(await pick('Exteriors'))).toEqual(['highrize.jpg', 'highrize-suite.jpg', 'vijetha-pool.jpg']);
    expect(names(await pick('Interiors'))).toEqual(['highrize-living.jpg', 'highrize-dining.jpg', 'highrize-kitchen.jpg', 'villas-night.jpg']);
    expect(names(await pick('Night renders'))).toEqual(['villas-night.jpg']);
    expect(ai.requests).toEqual([]); // the buttons don't need Claude
  });

  it('reads typed requests with Claude', async () => {
    const res = await pick('the pool and the terrace');
    expect(res.source).toBe('ai');
    expect(names(res)).toEqual(['highrize-suite.jpg', 'vijetha-pool.jpg']);
    expect(res.note).toBe('Only a few photos match, so the slides will repeat them.');
    expect(ai.requests).toEqual(['the pool and the terrace']);
    // Claude also gets the client's notes files.
    expect(ai.pickNotes.at(-1)?.map((n) => n.file)).toEqual(['README.txt']);
    // Nothing matches: the rules answer instead (all photos, with a note).
    const none = await pick('rooftop helipad');
    expect(none).toMatchObject({ source: 'rules' });
    expect(none.photos).toHaveLength(7);
  });

  it('keeps Claude’s labels when a later sync finds the photo unchanged', async () => {
    const before = ai.analyzed.length;
    await call(a.app, 'POST', '/drive/sync', { token });
    const p = await photosOf(highrize);
    expect(p['highrize-suite.jpg']).toMatchObject({ scene: 'exterior', subject: 'terrace', analysis: 'ai' });
    // Only the photo that failed is tried again.
    await analyzePhotos(a.app.ctx, (await call(a.app, 'GET', '/me', { token })).body.user.id, a.mockDrive);
    expect(ai.analyzed.length).toBe(before);
  });
});

describe('notes files in client folders', () => {
  let a: TestApp;
  let token: string;
  let clients: Awaited<ReturnType<typeof withDrive>>;
  const notesOf = async (name: string) => (await call(a.app, 'GET', `/clients/${clients.byName(name).id}`, { token })).body.notes as { name: string; chars: number }[];
  beforeAll(async () => {
    a = await makeApp();
    token = (await newUser(a)).token;
    clients = await withDrive(a, token);
  });
  afterAll(async () => a.close());

  it('reads README, Markdown and Google Docs files at sync', async () => {
    expect((await notesOf('Highrize Villas')).map((n) => n.name)).toEqual(['README.txt']);
    expect((await notesOf('Highrize Villas'))[0]!.chars).toBeGreaterThan(200);
    expect((await notesOf('Other Side Villas')).map((n) => n.name)).toEqual(['Project brief.md']);
    expect((await notesOf('Reliance Elysium')).map((n) => n.name)).toEqual(['Elysium overview']);
    expect(await notesOf('Vijetha Vaibhogam')).toEqual([]);
  });

  it('reads a file again only when it changed in Drive', async () => {
    const reads = a.mockDrive.readCount;
    await call(a.app, 'POST', '/drive/sync', { token });
    expect(a.mockDrive.readCount).toBe(reads);
    a.mockDrive.putDoc('mock-highrize', 'README.txt', `${String.fromCharCode(0xfeff)}Line 1\r\n\r\n\r\n\r\nLine 2   `);
    a.mockDrive.putDoc('mock-highrize', 'Amenities.md', 'Pool, gym, clubhouse.', 'text/markdown');
    await call(a.app, 'POST', '/drive/sync', { token });
    expect(a.mockDrive.readCount).toBe(reads + 2);
    // Sorted by name, tidied (no BOM, no run of blank lines, no trailing spaces).
    expect(await notesOf('Highrize Villas')).toEqual([
      { name: 'Amenities.md', chars: 21 },
      { name: 'README.txt', chars: 'Line 1\n\nLine 2'.length },
    ]);
  });
});
