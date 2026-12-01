/** Fixed lists the app and the API share. Keep in step with frontend/src/data. */

export const DECK_TYPES = ['Portfolio', 'Proposal', 'Moodboard'] as const;
export type DeckType = (typeof DECK_TYPES)[number];

/**
 * The deck templates (GET /templates). `blurb` is how a template looks; `bestFor` says when it
 * suits a deck, for the person choosing and for Claude when it picks one.
 */
export const TEMPLATES = [
  {
    id: 'classic',
    name: 'Classic',
    blurb: 'Full-bleed photos with the title over a soft fade; a cinematic cover',
    bestFor: 'Any deck. Lets big exterior, aerial and pool photos fill the page; the safe choice for a first send.',
  },
  {
    id: 'editorial',
    name: 'Editorial',
    blurb: 'Framed photos and magazine titles; a cover with the title above a wide photo band',
    bestFor: 'Interiors, design details and calm, premium homes. A quiet magazine feel with short titles.',
  },
  {
    id: 'split',
    name: 'Split',
    blurb: 'Photo beside a clean text panel with big page numbers; the cover title sits beside the hero photo',
    bestFor: 'Proposals with more to say on each slide: room for a longer title and a caption beside the photo.',
  },
  {
    id: 'bold',
    name: 'Bold',
    blurb: 'Photos over a band of strong colour; the cover is a full colour page',
    bestFor: 'Launches, night renders and towers. Strong brand colour that stands out on a phone.',
  },
] as const;
export type TemplateId = (typeof TEMPLATES)[number]['id'];
export const TEMPLATE_IDS = TEMPLATES.map((t) => t.id) as [string, ...string[]];

/*
 * A template is a starting point. Claude makes each deck its own with a palette, a typeface and a
 * layout per slide (the app draws them: frontend/src/data/deckDesign.ts has the colours and fonts).
 */

/** Colour palettes for a deck. 'brand' is the agent's own brand colour on white. */
export const PALETTES = [
  { id: 'brand', name: 'Brand', mood: 'The agent’s own brand colour on clean white. Use when the request asks for brand colours, or for a crisp corporate feel.' },
  { id: 'ivory', name: 'Ivory & Bronze', mood: 'Warm ivory with bronze. Quiet luxury: stone, wood, warm interiors, premium villas.' },
  { id: 'stone', name: 'Stone & Forest', mood: 'Soft stone with deep green. Gardens, landscaping, villas among trees, eco and wellness projects.' },
  { id: 'midnight', name: 'Midnight & Gold', mood: 'Deep night blue with gold, on dark pages. Night renders, towers, launches, high-end evening shots.' },
  { id: 'sand', name: 'Sand & Terracotta', mood: 'Sand with terracotta. Sunlit homes, Mediterranean or earthy architecture, courtyards.' },
  { id: 'mist', name: 'Mist & Navy', mood: 'Cool mist with navy. Modern apartments, glass towers, waterfronts, clean and confident.' },
  { id: 'porcelain', name: 'Porcelain & Charcoal', mood: 'White with charcoal. Minimal architecture, galleries, monochrome interiors, design-led portfolios.' },
] as const;
export const PALETTE_IDS = PALETTES.map((p) => p.id) as [string, ...string[]];
export type PaletteId = (typeof PALETTES)[number]['id'];

/** Typefaces for titles (body text is always the app's sans). */
export const TYPEFACES = [
  { id: 'modern', name: 'Modern sans', look: 'Clean geometric sans. Contemporary, direct, corporate.' },
  { id: 'classic', name: 'Classic serif', look: 'High-contrast serif. Timeless, editorial, premium homes.' },
  { id: 'luxe', name: 'Luxe serif', look: 'Elegant fine serif. Quiet luxury, boutique villas, refined interiors.' },
] as const;
export const TYPEFACE_IDS = TYPEFACES.map((t) => t.id) as [string, ...string[]];
export type TypefaceId = (typeof TYPEFACES)[number]['id'];

/** How a slide is laid out. The first slide is always drawn as the template's cover. */
export const SLIDE_LAYOUTS = [
  { id: 'cover', use: 'The first slide only: the template’s cover page with the deck name and a subtitle.' },
  { id: 'photo', use: 'One photo with a title and a one-line caption. The main slide.' },
  { id: 'feature', use: 'One photo beside a text panel: a title and a body of one to three sentences. For hero spaces worth a few words.' },
  { id: 'pair', use: 'Two related photos side by side (photoId and photo2Id) with a title and caption. For details that belong together, like kitchen and dining.' },
  { id: 'text', use: 'A context page: a title, a short paragraph and up to four facts, with a supporting photo at the side. For "About the project", "Location", "The brief", "Amenities". Only with real facts.' },
  { id: 'closing', use: 'The last slide, always: the Thank you page. Title "Thank you"; the caption is one warm line with a next step. The app adds the agent’s contact details (name, company, email, phone, website).' },
] as const;
export const SLIDE_LAYOUT_IDS = SLIDE_LAYOUTS.map((l) => l.id) as [string, ...string[]];
export type SlideLayout = (typeof SLIDE_LAYOUTS)[number]['id'];

/** The title of the last page of every deck (the Thank you page, with the agent's contact details). */
export const CLOSING_TITLE = 'Thank you';

/** A deck's look beyond its template. */
export type DeckDesign = { palette: PaletteId; type: TypefaceId };

export const ACCENTS = [
  { name: 'Deep blue', hex: '#0022FF' },
  { name: 'DriveFlow blue', hex: '#2F45FF' },
  { name: 'Teal', hex: '#0F766E' },
  { name: 'Forest', hex: '#15803D' },
  { name: 'Coral', hex: '#C2410C' },
  { name: 'Plum', hex: '#7E3AA0' },
] as const;

export const PHOTO_KINDS = ['exterior', 'interior', 'night'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];

export const PHOTO_CHOICES = ['Best of everything', 'Exteriors', 'Interiors', 'Night renders'] as const;

export const SLIDES_MIN = 4;
export const SLIDES_MAX = 40;
export const SLIDE_CHOICES = [8, 12, 15] as const;
/** Fewest photos a deck can be built from. */
export const MIN_DECK_PHOTOS = 3;

export const DECK_TITLE_MAX = 60;
export const SLIDE_TITLE_MAX = 80;
export const SLIDE_CAPTION_MAX = 140;
/** A feature or text slide's paragraph. */
export const SLIDE_BODY_MAX = 320;
/** Facts on a text slide ("4 BHK" / "Homes"). */
export const SLIDE_FACTS_MAX = 4;
export const FACT_LABEL_MAX = 24;
export const FACT_VALUE_MAX = 20;
export const BRAND_NAME_MAX = 40;
/** Text read from a client folder's README / notes files (per file, and for all of a client's files). */
export const NOTE_FILE_MAX = 12_000;
export const NOTES_MAX = 20_000;
