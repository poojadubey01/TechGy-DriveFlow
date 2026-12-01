import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { type Config, loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { ConsoleEmail } from '../src/services/email.js';
import type { MockDriveSource } from '../src/services/drive/mock.js';
import { type Analysis, rulesAnalysis } from '../src/domain/photoLabels.js';
import type { DeckWriter, RawDeck, RawSlide, WriteInput, WrittenDeck } from '../src/services/deckWriter.js';
import { finishDeck } from '../src/services/deckWriter.js';
import type { PhotoAi, PickablePhoto, PickResult } from '../src/services/photoAi.js';
import type { PushMessage, PushResult, PushSender } from '../src/services/push.js';

/**
 * Stands in for Claude: labels photos from a table keyed by file name (other photos get what their
 * name says, or "building"; names in `fail` fail like an API error), and picks photos whose tags
 * contain a word of the request.
 */
export class FakePhotoAi implements PhotoAi {
  readonly enabled = true;
  readonly analyzed: string[] = [];
  /** What each analysis was told about the photo's project and notes. */
  readonly contexts: { name: string; context?: string }[] = [];
  readonly requests: string[] = [];
  readonly pickNotes: (readonly { file: string; text: string }[] | undefined)[] = [];
  constructor(
    private readonly labels: Record<string, Analysis>,
    private readonly fail: ReadonlySet<string> = new Set(),
  ) {}
  async analyze(input: { image: Buffer; name: string; context?: string }): Promise<Analysis> {
    if (input.image.subarray(0, 2).toString('hex') !== 'ffd8') throw new Error('expected a JPEG');
    if (this.fail.has(input.name)) throw new Error(`could not label ${input.name}`);
    this.analyzed.push(input.name);
    this.contexts.push({ name: input.name, context: input.context });
    return this.labels[input.name] ?? rulesAnalysis(input.name) ?? { scene: 'exterior', night: false, subject: 'building', caption: 'The building from outside', tags: ['building'] };
  }
  async pick(input: { request: string; photos: readonly PickablePhoto[]; notes?: readonly { file: string; text: string }[] }): Promise<PickResult | null> {
    this.requests.push(input.request);
    this.pickNotes.push(input.notes);
    const words = new Set(input.request.toLowerCase().split(/\W+/));
    const photoIds = input.photos.filter((p) => p.tags.some((t) => words.has(t))).map((p) => p.id);
    return { photoIds, note: photoIds.length < 3 ? 'Only a few photos match, so the slides will repeat them.' : null };
  }
}

/**
 * Stands in for Claude designing a deck: night photos → "bold" in Midnight & Gold, otherwise
 * "editorial" in Ivory & Bronze (unless a template was asked for), the luxe typeface. Slide 1 is the
 * cover, slide 2 an "About the project" text page when the client has notes, slide 3 a pair, the last
 * a closing (not for moodboards), the rest photo slides titled from each photo's subject. `raw` can
 * replace the answer (to test the clean-up), and `fail` makes it return null like an API error.
 * Its answer goes through the real finishDeck.
 */
export class FakeDeckWriter implements DeckWriter {
  readonly enabled = true;
  readonly inputs: WriteInput[] = [];
  fail = false;
  raw: ((input: WriteInput) => RawDeck) | null = null;
  async write(input: WriteInput): Promise<WrittenDeck | null> {
    this.inputs.push(input);
    if (this.fail) return null;
    const night = input.photos.some((p) => p.night);
    const photo = (i: number) => input.photos[i % input.photos.length]!;
    const slides = Array.from({ length: input.slides }, (_, i): RawSlide => {
      const p = photo(i);
      const base = { photoId: p.id, photo2Id: null, title: `The ${p.subject ?? 'view'} ${i + 1}`, caption: p.caption ?? `Slide ${i + 1}`, body: null, facts: [] };
      if (i === 0) return { ...base, layout: 'cover' };
      if (i === 1 && input.notes.length) return { ...base, layout: 'text', title: 'About the project', caption: null, body: `Facts from ${input.notes[0]!.file}.`, facts: [{ label: 'Notes files', value: String(input.notes.length) }] };
      if (i === input.slides - 1 && input.deckType !== 'Moodboard') return { ...base, layout: 'closing', title: 'Let’s talk' };
      if (i === 2 && input.photos.length > 1) return { ...base, layout: 'pair', photo2Id: photo(i + 1).id };
      return { ...base, layout: 'photo' };
    });
    const raw: RawDeck = this.raw?.(input) ?? {
      template: night ? 'bold' : 'editorial',
      palette: night ? 'midnight' : 'ivory',
      typeface: 'luxe',
      title: `${input.client.name} ${night ? 'by night' : 'at a glance'}`,
      subtitle: input.client.meta || 'A walk through the project',
      slides,
      note: `I used the ${night ? 'Bold' : 'Editorial'} template for these photos.`,
    };
    return finishDeck(raw, input);
  }
}

/** Records pushes instead of sending them; tokens in `gone` answer DeviceNotRegistered. */
export class FakePush implements PushSender {
  readonly sent: PushMessage[] = [];
  readonly gone = new Set<string>();
  async send(messages: PushMessage[]): Promise<PushResult[]> {
    this.sent.push(...messages);
    return messages.map((m) => ({ to: m.to, ok: !this.gone.has(m.to), deviceGone: this.gone.has(m.to) }));
  }
}

export type TestApp = { app: FastifyInstance; email: ConsoleEmail; mockDrive: MockDriveSource; push: FakePush; close: () => Promise<void> };

/** A full app on a fresh in-memory Postgres, with the console outbox and the mock Drive. */
export async function makeApp(overrides: Partial<Config> = {}, deps: { photoAi?: PhotoAi; deckWriter?: DeckWriter } = {}): Promise<TestApp> {
  // Each app resizes photos into its own throwaway folder.
  const photoDir = mkdtempSync(path.join(tmpdir(), 'driveflow-photos-'));
  const config = loadConfig({ NODE_ENV: 'test' }, { PGLITE_DIR: 'memory', PHOTO_CACHE_DIR: photoDir, RATE_LIMIT: false, DEV_MOCKS: true, ...overrides });
  const database = createDatabase({ pgliteDir: 'memory' });
  await database.migrate();
  const email = new ConsoleEmail();
  const push = new FakePush();
  const app = await buildApp({ config, database, email, push, photoAi: deps.photoAi, deckWriter: deps.deckWriter });
  await app.ready();
  return {
    app,
    email,
    push,
    mockDrive: app.ctx.drive.mock!,
    close: async () => {
      // Let background photo resizing finish first, or it writes into the folder being deleted.
      await app.ctx.photoSizes.settled();
      await app.close();
      await database.close();
      rmSync(photoDir, { recursive: true, force: true });
    },
  };
}

export type Res<T = any> = { status: number; body: T; headers: Record<string, unknown>; raw: Buffer };

export async function call<T = any>(app: FastifyInstance, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, opts: { token?: string | null; body?: unknown; headers?: Record<string, string> } = {}): Promise<Res<T>> {
  const res = await app.inject({
    method,
    url,
    headers: { ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...opts.headers },
    ...(opts.body !== undefined ? { payload: opts.body as object } : {}),
  });
  const type = String(res.headers['content-type'] ?? '');
  return { status: res.statusCode, body: type.includes('json') && res.body ? res.json() : (res.body as T), headers: res.headers, raw: res.rawPayload };
}

/** The 6-digit code in the newest email to `to`. */
export function codeFor(t: TestApp, to: string) {
  const mail = t.email.latestFor(to);
  const code = mail?.text.match(/\b\d{6}\b/)?.[0];
  if (!code) throw new Error(`No code emailed to ${to}`);
  return code;
}

let counter = 0;

/** Signs up and verifies a new email account; returns its token and details. */
export async function newUser(t: TestApp, opts: { name?: string; company?: string; password?: string } = {}) {
  counter++;
  const email = `agent${counter}-${Date.now().toString(36)}@example.com`;
  const password = opts.password ?? 'walnut-river-42';
  const up = await call(t.app, 'POST', '/auth/sign-up', { body: { name: opts.name ?? 'Aisha Khan', email, company: opts.company ?? 'TechGy Link', password } });
  if (up.status !== 201) throw new Error(`sign-up failed: ${JSON.stringify(up.body)}`);
  const verified = await call(t.app, 'POST', '/auth/verify-email', { body: { email, code: codeFor(t, email) } });
  if (verified.status !== 200) throw new Error(`verify failed: ${JSON.stringify(verified.body)}`);
  return { token: verified.body.token as string, email, password, user: verified.body.user };
}

/** Connects the mock Drive, picks "Projects" and syncs it (4 clients, 7 photos each). */
export async function withDrive(t: TestApp, token: string) {
  await call(t.app, 'POST', '/drive/connect', { token, body: { mock: true } });
  await call(t.app, 'POST', '/drive/folder', { token, body: { folderId: 'mock-projects' } });
  const sync = await call(t.app, 'POST', '/drive/sync', { token });
  if (sync.status !== 200) throw new Error(`sync failed: ${JSON.stringify(sync.body)}`);
  const clients = (await call(t.app, 'GET', '/clients', { token })).body.clients as { id: string; name: string }[];
  const byName = (name: string) => clients.find((c) => c.name === name)!;
  return { clients, byName };
}
