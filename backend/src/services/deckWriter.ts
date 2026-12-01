import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

import type { SlideRow } from '../db/schema.js';
import {
  CLOSING_TITLE,
  DECK_TITLE_MAX,
  type DeckDesign,
  FACT_LABEL_MAX,
  FACT_VALUE_MAX,
  PALETTE_IDS,
  PALETTES,
  type PaletteId,
  SLIDE_BODY_MAX,
  SLIDE_CAPTION_MAX,
  SLIDE_FACTS_MAX,
  SLIDE_LAYOUT_IDS,
  SLIDE_LAYOUTS,
  type SlideLayout,
  SLIDE_TITLE_MAX,
  TEMPLATE_IDS,
  TEMPLATES,
  type TemplateId,
  TYPEFACE_IDS,
  TYPEFACES,
  type TypefaceId,
} from '../domain/catalog.js';

/** A photo the deck can use: its id, file name and the labels from the photo analysis. */
export type WriterPhoto = {
  id: string;
  name: string;
  scene: string | null;
  night: boolean | null;
  subject: string | null;
  caption: string | null;
  tags: readonly string[];
};

export type WriteInput = {
  client: { name: string; meta: string };
  deckType: string;
  /** How many slides to write. */
  slides: number;
  /** The agent's own words from the chat ("a warm proposal, mostly the pool and the garden"), if any. */
  request: string | null;
  /** The template the agent asked for; null = the writer chooses one from TEMPLATES. */
  template: TemplateId | null;
  /** The client's README / notes files from Drive: with the request, the only source of facts. */
  notes: readonly { file: string; text: string }[];
  /** The photos to use (already only the kind the agent asked for), in the agent's order. */
  photos: readonly WriterPhoto[];
};

export type WrittenDeck = {
  template: TemplateId;
  /** The palette and typeface chosen for this project. */
  design: DeckDesign;
  /** The deck's name (the cover title). */
  title: string;
  /** Exactly `slides` slides. The first is the cover (its caption is the subtitle); the last is always the Thank you page. */
  slides: SlideRow[];
  /** A sentence or two for the chat: what was made and why. */
  note: string | null;
};

/**
 * Designs and writes a deck with Claude: chooses the template (unless the agent named one), a
 * palette and typeface for the project, a layout for every slide, orders the photos and writes the
 * name, subtitle, titles, captions, paragraphs and facts (facts only from the notes and request).
 * Without a key, `enabled` is false and decks are built by the rules in domain/slides.ts.
 */
export interface DeckWriter {
  readonly enabled: boolean;
  /** The deck, or null when it can't write one (the caller then builds it by the rules). */
  write(input: WriteInput): Promise<WrittenDeck | null>;
}

export class NoDeckWriter implements DeckWriter {
  readonly enabled = false;
  async write() {
    return null;
  }
}

/** One slide as Claude returns it, before it is checked. */
export type RawSlide = {
  layout: string;
  photoId: string;
  photo2Id: string | null;
  title: string;
  caption: string | null;
  body: string | null;
  facts: { label: string; value: string }[];
};
/** What Claude returns, before it is checked. */
export type RawDeck = { template: string; palette: string; typeface: string; title: string; subtitle: string; slides: RawSlide[]; note: string };

const one = (s: string | null | undefined, max: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const LAYOUTS = new Set<string>(SLIDE_LAYOUT_IDS);

/** One written slide made safe: a known layout, this deck's photos, text cut to the app's limits. */
function cleanSlide(s: RawSlide, known: ReadonlySet<string>): SlideRow | null {
  if (!known.has(s.photoId)) return null;
  let layout = (LAYOUTS.has(s.layout) ? s.layout : 'photo') as SlideLayout;
  const title = one(s.title, SLIDE_TITLE_MAX) || 'Untitled';
  const row: SlideRow = { photoId: s.photoId, title };
  const caption = one(s.caption, SLIDE_CAPTION_MAX);
  if (caption && caption.toLowerCase() !== title.toLowerCase()) row.caption = caption;
  if (layout === 'pair') {
    if (s.photo2Id && s.photo2Id !== s.photoId && known.has(s.photo2Id)) row.photo2Id = s.photo2Id;
    else layout = 'photo';
  }
  if (layout === 'feature' || layout === 'text') {
    const body = one(s.body, SLIDE_BODY_MAX);
    if (body) row.body = body;
    else layout = 'photo';
  }
  if (layout === 'text') {
    const facts = (s.facts ?? [])
      .map((f) => ({ label: one(f.label, FACT_LABEL_MAX), value: one(f.value, FACT_VALUE_MAX) }))
      .filter((f) => f.label && f.value)
      .slice(0, SLIDE_FACTS_MAX);
    if (facts.length) row.facts = facts;
  }
  row.layout = layout;
  return row;
}

/**
 * Keeps only what's valid: a known template (the requested one always wins), a known palette and
 * typeface, photos from this deck, the cover first and the Thank you page always last, exactly
 * `input.slides` slides (repeating written photo slides when there are too few) and text cut to the
 * app's limits. Null when nothing usable came back.
 */
export function finishDeck(raw: RawDeck, input: WriteInput): WrittenDeck | null {
  const chosen = input.template ?? (TEMPLATE_IDS as readonly string[]).find((id) => id === raw.template);
  if (!chosen) return null;
  const known = new Set(input.photos.map((p) => p.id));
  const written = raw.slides.map((s) => cleanSlide(s, known)).filter((s): s is SlideRow => s !== null);
  if (written.length === 0) return null;

  const title = one(raw.title.replace(/^["“'‘]+|["”'’]+$/g, ''), DECK_TITLE_MAX) || written[0]!.title;
  const subtitle = one(raw.subtitle, SLIDE_CAPTION_MAX) || written[0]!.caption;
  const cover: SlideRow = { photoId: written[0]!.photoId, title, layout: 'cover', ...(subtitle ? { caption: subtitle } : {}) };

  const rest = written.slice(1);
  const last = rest.at(-1);
  const wrote = last?.layout === 'closing' ? last : null;
  // Every deck ends on the Thank you page: Claude's closing, else one over the cover photo. A sign-off
  // written as its title ("Let's find your home") moves into the caption when there is none.
  const signOff = wrote?.caption ?? (wrote && wrote.title.toLowerCase() !== CLOSING_TITLE.toLowerCase() && wrote.title !== 'Untitled' ? wrote.title : undefined);
  const closing: SlideRow = { photoId: wrote?.photoId ?? cover.photoId, title: CLOSING_TITLE, layout: 'closing', ...(signOff ? { caption: signOff } : {}) };
  // A cover or closing anywhere else becomes a photo slide.
  const middle = (wrote ? rest.slice(0, -1) : rest).map((s): SlideRow => (s.layout === 'cover' || s.layout === 'closing' ? { ...s, layout: 'photo' } : s));
  const room = input.slides - 2;
  const body = middle.slice(0, room);
  // Too few slides: repeat the written photo slides (never the cover, a text page or the closing).
  const repeatable = middle.filter((s) => s.layout !== 'text');
  const pool = repeatable.length ? repeatable : [{ photoId: cover.photoId, title: cover.title, layout: 'photo' as const }];
  for (let i = 0; body.length < room; i++) body.push({ ...pool[i % pool.length]! });

  const slides = [cover, ...body, closing];
  const palette = ((PALETTE_IDS as readonly string[]).includes(raw.palette) ? raw.palette : 'brand') as PaletteId;
  const type = ((TYPEFACE_IDS as readonly string[]).includes(raw.typeface) ? raw.typeface : 'modern') as TypefaceId;
  return { template: chosen as TemplateId, design: { palette, type }, title, slides, note: one(raw.note, 400) || null };
}

const WrittenSchema = z.object({
  template: z.enum(TEMPLATE_IDS),
  palette: z.enum(PALETTE_IDS),
  typeface: z.enum(TYPEFACE_IDS),
  title: z.string(),
  subtitle: z.string(),
  slides: z.array(
    z.object({
      layout: z.enum(SLIDE_LAYOUT_IDS),
      photoId: z.string(),
      photo2Id: z.string().nullable(),
      title: z.string(),
      caption: z.string().nullable(),
      body: z.string().nullable(),
      facts: z.array(z.object({ label: z.string(), value: z.string() })),
    }),
  ),
  note: z.string(),
});

const SYSTEM = `You are the designer and copywriter behind DriveFlow, an app real-estate agents and architects use to send beautiful photo decks to their clients. You get the client, the deck type, the exact number of slides, the agent's own request (if any), the agent's project notes from their Google Drive (README and notes files, if any), the app's templates, palettes, typefaces and slide layouts, and the photos. Each photo has labels from an earlier look at the image (scene, night, subject, caption, tags); the file name is only a hint.

The templates are starting points, not fixed designs. Make every deck feel made for this one project: choose the palette and typeface that suit its architecture and photos, give each slide the layout that shows it best, and write like a top agency would.

Design:
- template: if requestedTemplate is set, use exactly that one. Otherwise choose by bestFor, these photos and the request.
- palette: the one whose mood fits the project and photos (warm stone villas: ivory; gardens: stone; night renders and towers: midnight; sunlit earthy homes: sand; glass towers and waterfronts: mist; minimal design: porcelain). Use "brand" when the request asks for brand colours or a corporate look.
- typeface: "luxe" or "classic" for premium and residential work, "modern" for contemporary, commercial or tech-forward projects.

Slides: exactly the requested number.
- Slide 1 has layout "cover": the strongest exterior, aerial or hero photo. Its title is ignored (the deck title is used).
- The last slide always has layout "closing": the Thank you page, in every deck. Its title is exactly "Thank you"; its caption is one warm line with a next step, at most 90 characters ("Book a visit to the show villa this weekend."). Use a calm, strong photo, often the hero exterior. The app adds the agent's name, company, email, phone and website as a contact section, so don't write them.
- Between them, mostly "photo" slides, with variety: "feature" for hero spaces worth a few words, "pair" for two photos that belong together (kitchen and dining, two views of one room, day and night), and "text" for context pages ("About the project", "Location", "The brief", "Amenities") when the notes or request give real facts. Never put two "text" slides in a row; at most one "text" slide for every five slides.
- Portfolio: cover, an "About the project" text page if the notes have facts, then a walkthrough, then the closing. Proposal: cover, the brief or the offer, the highlights, then the Thank you page with a next step. Moodboard: mostly photo and pair slides with short, evocative titles and no facts, then the Thank you page.
- Photos: only ids from the list, never made up. Use every photo once before repeating any; with more slides than photos, repeat the strongest ones, never on two slides in a row, and pairs use two different photos. Order them like a walkthrough: arrival and the outside first, then living, dining, kitchen, bedrooms, bathrooms, then amenities, night shots last. If the request asks to focus on something, lead with it. The photo list already holds only what the agent asked for (for example only interiors): never talk about spaces the photos don't show.

Words:
- title (deck name): 2 to 6 words, at most 45 characters, specific to this client and request, for example "Lakeview Residences by night". No quotes or emoji.
- subtitle: one line for the cover, at most 80 characters, from the notes or the client description (for example "32 lakefront apartments in Pune"). If nothing is known, describe the deck ("A walk through the show villa").
- slide titles: 2 to 6 words, at most 45 characters, as an agent would headline them; no repeats.
- caption: one plain sentence, at most 90 characters, that adds something to the title. Null for text slides.
- body: for "feature" (1 to 2 sentences) and "text" (2 to 3 sentences), at most 260 characters. Null otherwise.
- facts: only on "text" slides, up to 4 short label and value pairs taken word for word from the notes or request (value at most 14 characters, label at most 20: "4 and 5 BHK" / "Homes", "9 acres" / "Site", "March 2027" / "Handover"). Empty otherwise.
- Facts, numbers, sizes, prices, places, names and amenities come only from the notes, the client description and the request. Never invent them, and never embellish them: no claims about security ("gated"), safety, distances ("a short walk"), views, quality, awards or availability unless those words' meaning is in the notes, description or request. Everything else describes what the photos visibly show. Without notes, describe the photos and skip facts.
- note: one or two short, friendly sentences to the agent: the template, palette and typeface you chose and why, and which notes files you used. Never mention ids or labels.

Write plain, warm, confident English: a Proposal persuades, a Portfolio shows the work, a Moodboard sets a feeling.`;

type Log = { warn: (o: object, m: string) => void };

/** Claude, with structured JSON output, at medium effort (designing a deck is real work). */
export class ClaudeDeckWriter implements DeckWriter {
  readonly enabled = true;

  constructor(
    private readonly client: Anthropic,
    private readonly model = 'claude-opus-5-5',
    private readonly log?: Log,
  ) {}

  async write(input: WriteInput): Promise<WrittenDeck | null> {
    try {
      const response = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: 16000,
        output_config: { effort: 'medium', format: betaZodOutputFormat(WrittenSchema) },
        // If the model declines, the API retries on a fallback model inside the same call.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        messages: [
          {
            role: 'user',
            content: JSON.stringify({
              client: { name: input.client.name, description: input.client.meta },
              deckType: input.deckType,
              slides: input.slides,
              request: input.request,
              requestedTemplate: input.template,
              projectNotes: input.notes,
              templates: TEMPLATES.map((t) => ({ id: t.id, name: t.name, look: t.blurb, bestFor: t.bestFor })),
              palettes: PALETTES.map((p) => ({ id: p.id, name: p.name, mood: p.mood })),
              typefaces: TYPEFACES.map((t) => ({ id: t.id, name: t.name, look: t.look })),
              layouts: SLIDE_LAYOUTS.map((l) => ({ id: l.id, use: l.use })),
              photos: input.photos.map((p) => ({ id: p.id, file: p.name, scene: p.scene, night: p.night, subject: p.subject, caption: p.caption, tags: p.tags })),
            }),
          },
        ],
      });
      if (response.stop_reason === 'refusal' || !response.parsed_output) throw new Error(`No usable deck (stop_reason: ${response.stop_reason})`);
      const deck = finishDeck(response.parsed_output, input);
      if (!deck) throw new Error('The written deck used none of the photos');
      return deck;
    } catch (err) {
      this.log?.warn({ err: err instanceof Anthropic.APIError ? { status: err.status, message: err.message } : String(err) }, 'Deck writer failed; building the deck by the rules');
      return null;
    }
  }
}

/** Claude when a key is configured, else no writer (decks are built by the rules). */
export function createDeckWriter(opts: { apiKey?: string; model?: string; log?: Log }): DeckWriter {
  if (!opts.apiKey) return new NoDeckWriter();
  // Designing a 40-slide deck takes a while: allow it time, but fall back to the rules rather than retry.
  const client = new Anthropic({ apiKey: opts.apiKey, timeout: 100_000, maxRetries: 0 });
  return new ClaudeDeckWriter(client, opts.model, opts.log);
}
