import { and, count, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { type Ctx, me, parse, photoPath, requireAuth } from '../context.js';
import type { Db } from '../db/client.js';
import { brandKits, clients, decks, deckVisits, driveConnections, photos, type SlideRow, type users } from '../db/schema.js';
import {
  DECK_TITLE_MAX,
  DECK_TYPES,
  FACT_LABEL_MAX,
  FACT_VALUE_MAX,
  NOTES_MAX,
  PALETTE_IDS,
  type PaletteId,
  SLIDE_BODY_MAX,
  SLIDE_CAPTION_MAX,
  SLIDE_FACTS_MAX,
  SLIDE_LAYOUT_IDS,
  type SlideLayout,
  SLIDE_TITLE_MAX,
  SLIDES_MAX,
  SLIDES_MIN,
  TEMPLATE_IDS,
  type TemplateId,
  TYPEFACE_IDS,
  type TypefaceId,
} from '../domain/catalog.js';
import { notesForClaude } from '../domain/notes.js';
import { sceneOf } from '../domain/photoLabels.js';
import { buildSlides, coverTitle, uniqueTitle } from '../domain/slides.js';
import { newShareId } from '../lib/crypto.js';
import { badRequest, notFound } from '../lib/errors.js';
import { brandFallback, getSettings, senderOf } from '../services/account.js';
import { deckPptx } from '../services/deckPptx.js';
import type { WrittenDeck } from '../services/deckWriter.js';
import { notify } from '../services/notify.js';
import { DEFAULT_PHOTO_SIZE, photoKey } from '../services/photoSizes.js';
import { clientPhotos } from './drive.js';

type DeckRow = typeof decks.$inferSelect;
type ClientRow = typeof clients.$inferSelect;

/** The cover slide always carries the deck's name. */
export const withCoverTitle = (deck: Pick<DeckRow, 'title' | 'slides'>) => deck.slides.map((s, i) => (i === 0 ? { ...s, title: deck.title } : s));

/** Every photo a slide list shows (pair slides show two). */
export const slidePhotoIds = (slides: readonly SlideRow[]) => slides.flatMap((s) => (s.photo2Id ? [s.photoId, s.photo2Id] : [s.photoId]));

/** A slide as the app gets it: its photos' URLs, its layout and text. */
export function slideView(ctx: Ctx, s: SlideRow, missing: ReadonlySet<string>) {
  return {
    photoId: s.photoId,
    title: s.title,
    caption: s.caption ?? null,
    url: photoPath(ctx, s.photoId),
    missing: missing.has(s.photoId),
    layout: s.layout ?? null,
    photo2: s.photo2Id ? { photoId: s.photo2Id, url: photoPath(ctx, s.photo2Id), missing: missing.has(s.photo2Id) } : null,
    body: s.body ?? null,
    facts: s.facts ?? [],
  };
}

/** Photo ids in `ids` that are gone from Drive (removed or never existed for this user). */
async function missingPhotos(db: Db, userId: string, ids: readonly string[]) {
  if (ids.length === 0) return new Set<string>();
  const rows = await db
    .select({ id: photos.id, removedAt: photos.removedAt })
    .from(photos)
    .where(and(eq(photos.userId, userId), inArray(photos.id, [...new Set(ids)])));
  const ok = new Set(rows.filter((r) => !r.removedAt).map((r) => r.id));
  return new Set(ids.filter((id) => !ok.has(id)));
}

const edited = (d: DeckRow) => JSON.stringify(d.slides) !== JSON.stringify(d.builtSlides);

export function deckSummary(ctx: Ctx, d: DeckRow, client: Pick<ClientRow, 'id' | 'name'>, opens: number) {
  const coverId = d.slides[0]?.photoId ?? null;
  return {
    id: d.id,
    client: { id: client.id, name: client.name },
    type: d.type,
    title: d.title,
    template: d.template,
    design: d.design ?? null,
    slides: d.slides.length,
    builtSlides: d.builtSlides.length,
    edited: edited(d),
    cover: coverId ? { photoId: coverId, url: photoPath(ctx, coverId) } : null,
    share: { id: d.shareId, url: `${ctx.config.SHARE_BASE_URL}${d.shareId}`, active: d.shareActive, allowPdf: d.shareAllowPdf },
    opens,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  };
}

async function deckDetail(ctx: Ctx, d: DeckRow, client: ClientRow, user: typeof users.$inferSelect) {
  const [opens] = await ctx.db.select({ n: count() }).from(deckVisits).where(eq(deckVisits.deckId, d.id));
  const slides = withCoverTitle(d);
  const missing = await missingPhotos(ctx.db, user.id, slidePhotoIds(slides));
  return {
    ...deckSummary(ctx, d, client, opens?.n ?? 0),
    client: { id: client.id, name: client.name, meta: client.meta },
    sourcePhotoIds: d.sourcePhotoIds,
    sender: senderOf(user),
    slideList: slides.map((s) => slideView(ctx, s, missing)),
  };
}

export async function deckRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db } = ctx;
  app.addHook('onRequest', requireAuth(ctx));

  const ownDeck = async (userId: string, id: string) => {
    const [row] = await db
      .select({ deck: decks, client: clients })
      .from(decks)
      .innerJoin(clients, eq(clients.id, decks.clientId))
      .where(and(eq(decks.id, id), eq(decks.userId, userId)));
    if (!row) throw notFound('That deck');
    return row;
  };
  const idParam = (params: unknown) => parse(z.object({ id: z.uuid() }), params).id;

  /** Your decks, newest first (optionally for one client). */
  app.get('/decks', async (req) => {
    const { user } = me(req);
    const q = parse(z.object({ clientId: z.uuid().optional() }), req.query);
    const rows = await db
      .select({ deck: decks, client: clients })
      .from(decks)
      .innerJoin(clients, eq(clients.id, decks.clientId))
      .where(and(eq(decks.userId, user.id), q.clientId ? eq(decks.clientId, q.clientId) : undefined))
      .orderBy(desc(decks.createdAt));
    const ids = rows.map((r) => r.deck.id);
    const opens = ids.length ? await db.select({ deckId: deckVisits.deckId, n: count() }).from(deckVisits).where(inArray(deckVisits.deckId, ids)).groupBy(deckVisits.deckId) : [];
    return { decks: rows.map((r) => deckSummary(ctx, r.deck, r.client, opens.find((o) => o.deckId === r.deck.id)?.n ?? 0)) };
  });

  /**
   * Builds a deck from the chosen photos (or all of the client's photos).
   * - With Claude (ANTHROPIC_API_KEY): Claude designs and writes it. It chooses the template from
   *   GET /templates (unless one was asked for), a palette and typeface for the project and a layout
   *   per slide, orders the photos and writes the name, subtitle, titles, captions, paragraphs and
   *   facts from what each photo shows, the agent's `request` and the client's notes files from Drive
   *   (README, .txt, .md, Google Docs). `writer` is 'ai'.
   * - Otherwise, or if that fails: `slides` pages cycling through the photos, the cover titled with
   *   the deck's name and the others by photo kind; template 'auto' = the default. `writer` is 'rules'.
   */
  app.post('/decks', async (req, reply) => {
    const { user } = me(req);
    const settings = await getSettings(db, user.id);
    const body = parse(
      z.object({
        clientId: z.uuid(),
        type: z.enum(DECK_TYPES),
        slides: z.number().int().min(SLIDES_MIN).max(SLIDES_MAX).optional(),
        title: z.string().trim().min(1).max(DECK_TITLE_MAX).optional(),
        photoIds: z.array(z.uuid()).min(1).max(200).optional(),
        /** A template id, or 'auto' to let Claude choose. */
        template: z.enum([...TEMPLATE_IDS, 'auto']).optional(),
        /** The agent's own words from the chat, for Claude to write from. */
        request: z.string().trim().max(500).optional(),
      }),
      req.body,
    );
    const [client] = await db
      .select()
      .from(clients)
      .where(and(eq(clients.id, body.clientId), eq(clients.userId, user.id)));
    if (!client) throw notFound('That client');
    const gallery = await clientPhotos(db, client.id);

    let chosen = gallery;
    if (body.photoIds) {
      const byId = new Map(gallery.map((p) => [p.id, p]));
      const unique = [...new Set(body.photoIds)];
      if (unique.some((id) => !byId.has(id))) throw badRequest('invalid_photos', 'Some of those photos aren’t in this client’s folder any more.');
      // Any number from one: a deck of only exteriors may have just two, and its slides repeat them.
      chosen = unique.map((id) => byId.get(id)!);
    }
    if (chosen.length === 0) throw badRequest('no_photos', 'This client’s folder has no photos yet. Add some in Google Drive and sync.');

    const count = body.slides ?? settings.defaultSlides;
    const asked = body.template && body.template !== 'auto' ? (body.template as TemplateId) : null;
    let written: WrittenDeck | null = null;
    if (ctx.deckWriter.enabled) {
      written = await ctx.deckWriter.write({
        client: { name: client.name, meta: client.meta },
        deckType: body.type,
        slides: count,
        request: body.request || null,
        template: asked,
        notes: notesForClaude(client.notes, NOTES_MAX),
        photos: chosen.map((p) => ({ id: p.id, name: p.name, scene: sceneOf(p), night: p.night, subject: p.subject, caption: p.caption, tags: p.tags })),
      });
    }

    const taken = new Set((await db.select({ title: decks.title }).from(decks).where(and(eq(decks.userId, user.id), eq(decks.clientId, client.id)))).map((r) => r.title));
    const title = uniqueTitle((body.title ?? (written?.title || coverTitle(client, body.type))).slice(0, DECK_TITLE_MAX), taken);
    const slides: SlideRow[] = written ? written.slides.map((s, i) => (i === 0 ? { ...s, title } : s)) : buildSlides(chosen, count, title);

    let deck: DeckRow | undefined;
    for (let attempt = 0; !deck && attempt < 5; attempt++) {
      const rows = await db
        .insert(decks)
        .values({
          userId: user.id,
          clientId: client.id,
          type: body.type,
          title,
          template: written?.template ?? asked ?? settings.defaultTemplate,
          design: written?.design ?? null,
          builtSlides: slides,
          slides,
          sourcePhotoIds: body.photoIds ? chosen.map((p) => p.id) : null,
          shareId: newShareId(),
        })
        .onConflictDoNothing({ target: decks.shareId })
        .returning();
      deck = rows[0];
    }
    if (!deck) throw new Error('Could not create a unique share link');

    await notify(ctx, user.id, {
      kind: 'ready',
      title: 'Your deck is ready',
      body: `${client.name} · ${deck.title}, ${slides.length} slides`,
      target: { pathname: '/ready', params: { deck: deck.id } },
    });
    // `writer` and `note` (Claude's sentence about the deck) are for the chat; they aren't stored.
    return reply.code(201).send({ ...(await deckDetail(ctx, deck, client, user)), writer: written ? 'ai' : 'rules', note: written?.note ?? null });
  });

  app.get('/decks/:id', async (req) => {
    const { user } = me(req);
    const { deck, client } = await ownDeck(user.id, idParam(req.params));
    return deckDetail(ctx, deck, client, user);
  });

  /** Renames the deck (the cover follows), changes its template and/or its design (palette and title typeface; null = the brand look). */
  app.patch('/decks/:id', async (req) => {
    const { user } = me(req);
    const id = idParam(req.params);
    const body = parse(
      z.object({
        title: z.string().trim().min(1, 'Give the deck a name.').max(DECK_TITLE_MAX).optional(),
        template: z.enum(TEMPLATE_IDS).optional(),
        design: z.object({ palette: z.enum(PALETTE_IDS), type: z.enum(TYPEFACE_IDS) }).nullable().optional(),
      }),
      req.body,
    );
    const { client } = await ownDeck(user.id, id);
    const design = body.design === undefined ? {} : { design: body.design ? { palette: body.design.palette as PaletteId, type: body.design.type as TypefaceId } : null };
    const [deck] = await db
      .update(decks)
      .set({ ...(body.title ? { title: body.title } : {}), ...(body.template ? { template: body.template } : {}), ...design, updatedAt: new Date() })
      .where(eq(decks.id, id))
      .returning();
    return deckDetail(ctx, deck!, client, user);
  });

  /**
   * The deck as a PowerPoint file (.pptx) to edit in PowerPoint, Keynote or Google Slides: every
   * title, caption, paragraph and fact is a text box and every photo a picture, in the deck's
   * template, palette and typeface, ending with the Thank you page.
   */
  app.get('/decks/:id/pptx', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { user } = me(req);
    const { deck, client } = await ownDeck(user.id, idParam(req.params));
    const slides = withCoverTitle(deck);
    const ids = [...new Set(slidePhotoIds(slides))];
    const rows = ids.length ? await db.select().from(photos).where(and(eq(photos.userId, user.id), inArray(photos.id, ids))) : [];
    const live = new Map(rows.filter((r) => !r.removedAt).map((r) => [r.id, r]));
    const [conn] = await db.select().from(driveConnections).where(eq(driveConnections.userId, user.id));
    const source = conn ? ctx.drive.sourceFor(conn) : null;
    const [brand] = await db.select().from(brandKits).where(eq(brandKits.userId, user.id));
    const file = await deckPptx({
      title: deck.title,
      kind: deck.type,
      clientName: client.name,
      template: deck.template as TemplateId,
      design: deck.design ?? null,
      slides,
      sender: senderOf(user),
      brand: brand?.on ? { name: brand.name.trim() || brandFallback(user), accent: brand.accent } : null,
      photoFile: async (photoId) => {
        const p = live.get(photoId);
        if (!p || !source) return null;
        return ctx.photoSizes.file(photoKey(p), DEFAULT_PHOTO_SIZE, async () => (await source.download(p.driveFileId)).stream);
      },
    });
    const name = `${client.name} - ${deck.title}.pptx`.replace(/[\\/:*?"<>|]+/g, '');
    // Plain-ASCII fallback name for old clients; filename* carries the real one.
    const ascii = name.replace(/[^\x20-\x7e]/g, '_');
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
      .header('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header('Cache-Control', 'no-store')
      .send(file);
  });

  /** Saves Edit deck: the full slide list in order (reordered, renamed or removed slides). */
  app.put('/decks/:id/slides', async (req) => {
    const { user } = me(req);
    const id = idParam(req.params);
    const body = parse(
      z.object({
        slides: z
          .array(
            z.object({
              photoId: z.uuid(),
              title: z.string().trim().min(1, 'Every slide needs a title.').max(SLIDE_TITLE_MAX),
              caption: z.string().trim().max(SLIDE_CAPTION_MAX).nullish(),
              layout: z.enum(SLIDE_LAYOUT_IDS).nullish(),
              photo2Id: z.uuid().nullish(),
              body: z.string().trim().max(SLIDE_BODY_MAX).nullish(),
              facts: z
                .array(z.object({ label: z.string().trim().min(1).max(FACT_LABEL_MAX), value: z.string().trim().min(1).max(FACT_VALUE_MAX) }))
                .max(SLIDE_FACTS_MAX)
                .nullish(),
            }),
          )
          .min(1, 'A deck needs at least one slide.')
          .max(SLIDES_MAX),
      }),
      req.body,
    );
    const { client, deck: current } = await ownDeck(user.id, id);
    const allowed = new Set(slidePhotoIds([...current.builtSlides, ...current.slides]));
    const asked = [...new Set(body.slides.flatMap((s) => (s.photo2Id ? [s.photoId, s.photo2Id] : [s.photoId])))];
    const own = await db
      .select({ id: photos.id })
      .from(photos)
      .where(and(eq(photos.clientId, client.id), inArray(photos.id, asked)));
    own.forEach((p) => allowed.add(p.id));
    if (asked.some((id) => !allowed.has(id))) throw badRequest('invalid_photos', 'Slides can only use this client’s photos.');
    const slides: SlideRow[] = body.slides.map((s, i) => ({
      photoId: s.photoId,
      title: i === 0 ? current.title : s.title,
      ...(s.caption ? { caption: s.caption } : {}),
      ...(s.layout ? { layout: s.layout as SlideLayout } : {}),
      ...(s.photo2Id && s.photo2Id !== s.photoId ? { photo2Id: s.photo2Id } : {}),
      ...(s.body ? { body: s.body } : {}),
      ...(s.facts?.length ? { facts: s.facts } : {}),
    }));
    const [deck] = await db
      .update(decks)
      .set({ slides, updatedAt: new Date() })
      .where(eq(decks.id, id))
      .returning();
    return deckDetail(ctx, deck!, client, user);
  });

  /** "Reset" in Edit deck: back to the slides as built. */
  app.post('/decks/:id/reset', async (req) => {
    const { user } = me(req);
    const id = idParam(req.params);
    const { client, deck: current } = await ownDeck(user.id, id);
    const [deck] = await db
      .update(decks)
      .set({ slides: current.builtSlides, updatedAt: new Date() })
      .where(eq(decks.id, id))
      .returning();
    return deckDetail(ctx, deck!, client, user);
  });

  app.delete('/decks/:id', async (req, reply) => {
    const { user } = me(req);
    const id = idParam(req.params);
    await ownDeck(user.id, id);
    await db.delete(decks).where(eq(decks.id, id));
    return reply.code(204).send();
  });

  /* ------------------------------------------------------------- sharing */

  const shareView = (d: DeckRow) => ({ id: d.shareId, url: `${ctx.config.SHARE_BASE_URL}${d.shareId}`, active: d.shareActive, allowPdf: d.shareAllowPdf });

  app.get('/decks/:id/share', async (req) => shareView((await ownDeck(me(req).user.id, idParam(req.params))).deck));

  /** Stop / restart sharing, allow or block the PDF download on the client's page. */
  app.patch('/decks/:id/share', async (req) => {
    const { user } = me(req);
    const id = idParam(req.params);
    const body = parse(z.object({ active: z.boolean().optional(), allowPdf: z.boolean().optional() }), req.body);
    await ownDeck(user.id, id);
    const [deck] = await db
      .update(decks)
      .set({ ...(body.active !== undefined ? { shareActive: body.active } : {}), ...(body.allowPdf !== undefined ? { shareAllowPdf: body.allowPdf } : {}), updatedAt: new Date() })
      .where(eq(decks.id, id))
      .returning();
    return shareView(deck!);
  });

  /** A brand-new link; the old one stops working at once. */
  app.post('/decks/:id/share/new-link', async (req) => {
    const { user } = me(req);
    const id = idParam(req.params);
    await ownDeck(user.id, id);
    for (let attempt = 0; attempt < 5; attempt++) {
      const rows = await db
        .update(decks)
        .set({ shareId: newShareId(), shareActive: true, updatedAt: new Date() })
        .where(eq(decks.id, id))
        .returning()
        .catch((e: unknown) => {
          // 23505 = unique violation (drizzle may wrap the driver error in `cause`).
          const code = (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code;
          if (code === '23505') return [];
          throw e;
        });
      if (rows[0]) return shareView(rows[0]);
    }
    throw new Error('Could not create a unique share link');
  });

  /* ------------------------------------------------------------ activity */

  /** Client views of the share link: visits (newest first), time per slide and PDF downloads. */
  app.get('/decks/:id/activity', async (req) => {
    const { user } = me(req);
    const { deck } = await ownDeck(user.id, idParam(req.params));
    const visits = await db.select().from(deckVisits).where(eq(deckVisits.deckId, deck.id)).orderBy(desc(deckVisits.startedAt));
    const perSlide = Array.from({ length: deck.slides.length }, (_, i) => visits.reduce((sum, v) => sum + (v.slideSeconds[i] ?? 0), 0));
    return {
      opens: visits.length,
      totalSeconds: visits.reduce((s, v) => s + v.seconds, 0),
      downloads: visits.filter((v) => v.downloadedAt).length,
      perSlide,
      visits: visits.map((v) => ({
        id: v.id,
        startedAt: v.startedAt.toISOString(),
        lastSeenAt: v.lastSeenAt.toISOString(),
        device: v.device,
        seconds: v.seconds,
        downloaded: Boolean(v.downloadedAt),
      })),
    };
  });
}
