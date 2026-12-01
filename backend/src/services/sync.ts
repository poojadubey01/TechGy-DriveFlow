import { readFile } from 'node:fs/promises';

import { and, asc, eq, inArray, isNull, ne, notInArray, or } from 'drizzle-orm';

import { type ClientNote, clients, driveConnections, photos } from '../db/schema.js';
import { NOTE_FILE_MAX, NOTES_MAX } from '../domain/catalog.js';
import { cleanNoteText, notesAboutPhoto } from '../domain/notes.js';
import { type Analysis, kindOf, rulesAnalysis } from '../domain/photoLabels.js';
import type { Db } from '../db/client.js';
import type { DriveDoc, DriveSource } from './drive/index.js';
import { notify, type NotifyDeps } from './notify.js';
import type { PhotoAi } from './photoAi.js';
import { photoKey, type PhotoSizes } from './photoSizes.js';

type PhotoRow = typeof photos.$inferSelect;

/** Stored labels from a file-name analysis (or empty labels when the name says nothing). */
function ruleLabels(a: Analysis | null, now: Date) {
  return a
    ? { scene: a.scene, night: a.night, subject: a.subject, caption: null, tags: a.tags, analysis: 'rules', analyzedAt: now }
    : { scene: null, night: null, subject: null, caption: null, tags: [], analysis: null, analyzedAt: null };
}

const sameVersion = (p: PhotoRow, modified: Date | null) => (p.driveModifiedAt?.getTime() ?? 0) === (modified?.getTime() ?? 0);

export type SyncResult = { clients: number; photos: number; newPhotos: number };

/**
 * A client folder's README / notes files (.txt, .md, Google Docs) as text. Files that haven't changed
 * since the last sync keep their stored text instead of being downloaded again. If Drive can't list
 * them, the stored notes stay.
 */
async function readNotes(source: DriveSource, folderId: string, stored: readonly ClientNote[]): Promise<ClientNote[]> {
  let docs: DriveDoc[];
  try {
    docs = await source.listDocs(folderId);
  } catch {
    return [...stored];
  }
  const out: ClientNote[] = [];
  let total = 0;
  for (const d of docs) {
    if (total >= NOTES_MAX) break;
    let text = stored.find((n) => n.fileId === d.id && n.modifiedTime === d.modifiedTime)?.text;
    if (text === undefined) {
      try {
        text = cleanNoteText(await source.readDoc(d, NOTE_FILE_MAX)).slice(0, NOTE_FILE_MAX);
      } catch {
        text = stored.find((n) => n.fileId === d.id)?.text ?? '';
      }
    }
    text = text.slice(0, NOTES_MAX - total);
    if (!text) continue;
    total += text.length;
    out.push({ fileId: d.id, name: d.name, modifiedTime: d.modifiedTime, text });
  }
  return out;
}

/**
 * Reads the chosen Drive folder: every sub-folder becomes a client and its images become that
 * client's photos; its README / notes files are stored as the client's notes (Claude reads them).
 * Folders or photos that disappeared are marked removed (old decks keep working where they can). Kinds set by hand are kept. Sends a "new photos" notification after the first sync.
 */
export async function syncDrive(deps: NotifyDeps, userId: string, source: DriveSource, folder: { id: string; name: string }, firstSync: boolean): Promise<SyncResult> {
  const { db } = deps;
  const subfolders = await source.listFolders(folder.id);
  const images = await Promise.all(subfolders.map((f) => source.listImages(f.id)));
  // Notes files are read outside the transaction (network calls), reusing what's stored.
  const before = subfolders.length
    ? await db
        .select({ folder: clients.driveFolderId, notes: clients.notes })
        .from(clients)
        .where(and(eq(clients.userId, userId), inArray(clients.driveFolderId, subfolders.map((f) => f.id))))
    : [];
  const notes = await Promise.all(subfolders.map((f) => readNotes(source, f.id, before.find((b) => b.folder === f.id)?.notes ?? [])));

  const result: SyncResult = { clients: subfolders.length, photos: 0, newPhotos: 0 };
  const newByClient: { clientId: string; name: string; count: number }[] = [];

  await db.transaction(async (tx) => {
    const now = new Date();
    const seenFolders = subfolders.map((f) => f.id);
    // Clients whose folder is gone (or that belong to a previously chosen folder) are hidden.
    await tx
      .update(clients)
      .set({ removedAt: now, updatedAt: now })
      .where(and(eq(clients.userId, userId), isNull(clients.removedAt), seenFolders.length ? notInArray(clients.driveFolderId, seenFolders) : undefined));

    for (const [i, sub] of subfolders.entries()) {
      const [existing] = await tx
        .select()
        .from(clients)
        .where(and(eq(clients.userId, userId), eq(clients.driveFolderId, sub.id)));
      let clientId: string;
      if (existing) {
        clientId = existing.id;
        await tx
          .update(clients)
          .set({ name: sub.name, meta: existing.meta || sub.description.slice(0, 80), notes: notes[i] ?? [], removedAt: null, updatedAt: now })
          .where(eq(clients.id, existing.id));
      } else {
        const [row] = await tx
          .insert(clients)
          .values({ userId, driveFolderId: sub.id, name: sub.name, meta: sub.description.slice(0, 80), notes: notes[i] ?? [] })
          .returning({ id: clients.id });
        clientId = row!.id;
      }

      const files = images[i] ?? [];
      result.photos += files.length;
      const known = await tx.select().from(photos).where(eq(photos.clientId, clientId));
      const byFile = new Map(known.map((p) => [p.driveFileId, p]));
      let added = 0;
      for (const [position, f] of files.entries()) {
        const rules = rulesAnalysis(f.name, f.description);
        const prev = byFile.get(f.id);
        const values = {
          name: f.name,
          mimeType: f.mimeType,
          width: f.width,
          height: f.height,
          position,
          driveModifiedAt: f.modifiedTime ? new Date(f.modifiedTime) : null,
          removedAt: null,
        };
        if (prev) {
          // Labels set by hand stay; so do Claude's labels while the file is unchanged. Otherwise
          // the file name decides again (and Claude looks at a changed photo again later).
          const keep = prev.kindManual || (prev.analysis === 'ai' && sameVersion(prev, values.driveModifiedAt));
          await tx
            .update(photos)
            .set(keep ? values : { ...values, ...ruleLabels(rules, now), kind: rules ? kindOf(rules) : null })
            .where(eq(photos.id, prev.id));
        } else {
          await tx.insert(photos).values({ ...values, ...ruleLabels(rules, now), userId, clientId, driveFileId: f.id, kind: rules ? kindOf(rules) : null });
          added++;
        }
      }
      const gone = known.filter((p) => !p.removedAt && !files.some((f) => f.id === p.driveFileId)).map((p) => p.id);
      if (gone.length) await tx.update(photos).set({ removedAt: now }).where(inArray(photos.id, gone));
      if (added) newByClient.push({ clientId, name: sub.name, count: added });
      result.newPhotos += added;
    }

    await tx.update(driveConnections).set({ lastSyncAt: now }).where(eq(driveConnections.userId, userId));
  });

  if (!firstSync && result.newPhotos > 0) {
    const one = newByClient.length === 1 ? newByClient[0]! : null;
    await notify(deps, userId, {
      kind: 'photos',
      title: `${result.newPhotos} new ${result.newPhotos === 1 ? 'photo' : 'photos'} in Google Drive`,
      body: one ? `Added to ${folder.name} / ${one.name}` : `Added to ${newByClient.length} clients in ${folder.name}`,
      target: one ? { pathname: '/client/[id]', params: { id: one.clientId } } : { pathname: '/clients' },
    });
  }
  return result;
}

/**
 * After a sync: resizes the user's photos that aren't ready yet, in the background and in Drive
 * order, so they open quickly the first time.
 */
export async function warmPhotos(deps: { db: Db; photoSizes: PhotoSizes }, userId: string, source: DriveSource) {
  const list = await deps.db
    .select()
    .from(photos)
    .where(and(eq(photos.userId, userId), isNull(photos.removedAt)))
    .orderBy(asc(photos.clientId), asc(photos.position));
  for (const photo of list) deps.photoSizes.warm(photoKey(photo), async () => (await source.download(photo.driveFileId)).stream);
}

export type AnalyzeDeps = { db: Db; photoSizes: PhotoSizes; photoAi: PhotoAi; log?: { warn: (o: object, m: string) => void } };

const analyzing = new Map<string, Promise<number>>();

/**
 * After a sync: has Claude look at the user's photos that only have file-name labels (or none) and
 * store what each one shows. Runs in the background, two photos at a time, one run per user. Kinds
 * set by hand stay; those photos still get a caption and tags. Stops early after repeated failures
 * (a bad key, Claude unreachable): their file-name labels stay, and the next sync tries again.
 * Resolves to the number of photos labelled.
 */
export function analyzePhotos(deps: AnalyzeDeps, userId: string, source: DriveSource): Promise<number> {
  if (!deps.photoAi.enabled) return Promise.resolve(0);
  const running = analyzing.get(userId);
  if (running) return running;
  const run = (async () => {
    const queue = await deps.db
      .select()
      .from(photos)
      .where(and(eq(photos.userId, userId), isNull(photos.removedAt), or(isNull(photos.analysis), ne(photos.analysis, 'ai'))))
      .orderBy(asc(photos.clientId), asc(photos.position));
    // The project each photo belongs to, and what its notes files say about it, help Claude name it.
    const owners = new Map((await deps.db.select({ id: clients.id, name: clients.name, meta: clients.meta, notes: clients.notes }).from(clients).where(eq(clients.userId, userId))).map((c) => [c.id, c]));
    const contextFor = (p: PhotoRow) => {
      const c = owners.get(p.clientId);
      if (!c) return undefined;
      const lines = notesAboutPhoto(c.notes, p.name);
      return [`Project: ${c.name}${c.meta ? ` (${c.meta})` : ''}`, ...(lines.length ? ['The agent’s notes about this file:', ...lines] : [])].join('\n');
    };
    let labelled = 0;
    let failuresInARow = 0;
    const worker = async () => {
      for (let p = queue.shift(); p && failuresInARow < 3; p = queue.shift()) {
        try {
          const file = await deps.photoSizes.file(photoKey(p), 800, async () => (await source.download(p.driveFileId)).stream);
          const a = await deps.photoAi.analyze({ image: await readFile(file), name: p.name, context: contextFor(p) });
          const labels = { subject: a.subject, caption: a.caption, tags: a.tags, analysis: 'ai', analyzedAt: new Date() };
          await deps.db
            .update(photos)
            .set(p.kindManual ? labels : { ...labels, scene: a.scene, night: a.night, kind: kindOf(a) })
            // Skip it if a sync changed the photo meanwhile: the next run labels the new version.
            .where(and(eq(photos.id, p.id), p.driveModifiedAt ? eq(photos.driveModifiedAt, p.driveModifiedAt) : isNull(photos.driveModifiedAt)));
          labelled++;
          failuresInARow = 0;
        } catch (err) {
          failuresInARow++;
          deps.log?.warn({ err: String(err), photoId: p.id }, 'Photo analysis failed; the photo keeps its file-name labels');
        }
      }
    };
    await Promise.all([worker(), worker()]);
    return labelled;
  })().finally(() => analyzing.delete(userId));
  analyzing.set(userId, run);
  return run;
}
