import { CormorantGaramond_600SemiBold } from '@expo-google-fonts/cormorant-garamond/600SemiBold';
import { PlayfairDisplay_500Medium } from '@expo-google-fonts/playfair-display/500Medium';

import { colors, fonts } from '@/theme/tokens';

import type { TemplateId } from './templates';

/*
 * A deck's look beyond its template: the palette and title typeface Claude chose for the project,
 * and a layout per slide. Shared by the app's slides (components/SlideView.tsx) and the PDF
 * (lib/deckPdf.ts), so both draw the same design. Ids match the API (backend/src/domain/catalog.ts).
 */

export type PaletteId = 'brand' | 'ivory' | 'stone' | 'midnight' | 'sand' | 'mist' | 'porcelain';
export type TypefaceId = 'modern' | 'classic' | 'luxe';
export type DeckDesign = { palette: PaletteId; type: TypefaceId };
export type SlideLayout = 'cover' | 'photo' | 'feature' | 'pair' | 'text' | 'closing';
export type SlideFact = { label: string; value: string };

export type Palette = {
  /** Page colour of the framed layouts. */
  bg: string;
  /** Titles on `bg`. */
  ink: string;
  /** Captions and paragraphs on `bg` (at least 4.5:1). */
  muted: string;
  /** Eyebrows, rules and numbers on `bg`; the page colour of Bold. */
  accent: string;
  /** Text on `accent`. */
  onAccent: string;
  /** Hairlines on `bg`. */
  line: string;
  /** "r,g,b" of the wash over photos (the Classic fade, the closing slide). */
  shade: string;
};

/** 'brand' takes the agent's brand colour as its accent. */
const PALETTES: Record<PaletteId, Omit<Palette, 'accent'> & { accent: string | null }> = {
  brand: { bg: '#FFFFFF', ink: colors.ink, muted: colors.muted, accent: null, onAccent: '#FFFFFF', line: colors.line, shade: '20,30,120' },
  ivory: { bg: '#F7F3EC', ink: '#2B241C', muted: '#6B6054', accent: '#84603A', onAccent: '#FFFFFF', line: '#E4DCCD', shade: '38,28,18' },
  stone: { bg: '#F0F0EA', ink: '#1D2A23', muted: '#59635C', accent: '#2F5D46', onAccent: '#FFFFFF', line: '#DCDDD3', shade: '16,30,23' },
  midnight: { bg: '#121826', ink: '#F4EFE6', muted: '#B3AC9F', accent: '#C9A45C', onAccent: '#121826', line: '#2A3245', shade: '8,11,20' },
  sand: { bg: '#F6EEE5', ink: '#2F231D', muted: '#6E5A4D', accent: '#A9502F', onAccent: '#FFFFFF', line: '#E6D8C9', shade: '42,22,12' },
  mist: { bg: '#EDF1F5', ink: '#14223A', muted: '#53617A', accent: '#1F3B63', onAccent: '#FFFFFF', line: '#D6DEE7', shade: '10,20,38' },
  porcelain: { bg: '#FAFAF7', ink: '#1B1B1A', muted: '#5F5F5A', accent: '#33332F', onAccent: '#FFFFFF', line: '#E5E5DF', shade: '14,14,14' },
};

export type Typeface = {
  /** Font family for titles (the app's name for it; the PDF embeds the same file). */
  font: string;
  /** Size multiplier, so the three faces look the same size. */
  scale: number;
  /** Letter spacing as a share of the font size. */
  tracking: number;
};

export const TYPEFACES: Record<TypefaceId, Typeface> = {
  modern: { font: fonts.semibold, scale: 1, tracking: -0.02 },
  classic: { font: 'PlayfairDisplay_500Medium', scale: 1.02, tracking: -0.005 },
  luxe: { font: 'CormorantGaramond_600SemiBold', scale: 1.16, tracking: 0 },
};

/** Title fonts to load with the app's own (see app/_layout.tsx); the PDF embeds the same files. */
export const DECK_FONTS = { PlayfairDisplay_500Medium, CormorantGaramond_600SemiBold } as const;

const PALETTE_NAMES: Record<PaletteId, string> = {
  brand: 'Brand colour',
  ivory: 'Ivory & Bronze',
  stone: 'Stone & Forest',
  midnight: 'Midnight & Gold',
  sand: 'Sand & Terracotta',
  mist: 'Mist & Navy',
  porcelain: 'Porcelain & Charcoal',
};
const TYPEFACE_NAMES: Record<TypefaceId, string> = { modern: 'Modern sans', classic: 'Classic serif', luxe: 'Luxe serif' };

/** The palettes to choose from in Edit deck, in order ('brand' has no accent of its own: it takes the brand colour). */
export const PALETTE_CHOICES = (Object.keys(PALETTES) as PaletteId[]).map((id) => ({ id, name: PALETTE_NAMES[id], bg: PALETTES[id].bg, accent: PALETTES[id].accent }));

/** The title typefaces to choose from in Edit deck. */
export const TYPEFACE_CHOICES = (Object.keys(TYPEFACES) as TypefaceId[]).map((id) => ({ id, name: TYPEFACE_NAMES[id], font: TYPEFACES[id].font, scale: TYPEFACES[id].scale }));

/** The brand look, which a deck without a design is drawn with. */
export const BRAND_DESIGN: DeckDesign = { palette: 'brand', type: 'modern' };

/** "Midnight & Gold · Luxe serif", or null for the brand look. */
export function designName(d: DeckDesign | null | undefined): string | null {
  return d ? `${PALETTE_NAMES[d.palette]} · ${TYPEFACE_NAMES[d.type]}` : null;
}

const isPalette = (v: unknown): v is PaletteId => typeof v === 'string' && v in PALETTES;
const isTypeface = (v: unknown): v is TypefaceId => typeof v === 'string' && v in TYPEFACES;

/** A design from the API, or null (decks built by the rules, older decks): unknown ids fall back to the brand look. */
export function designFromApi(d: unknown): DeckDesign | null {
  if (!d || typeof d !== 'object') return null;
  const { palette, type } = d as { palette?: unknown; type?: unknown };
  return { palette: isPalette(palette) ? palette : 'brand', type: isTypeface(type) ? type : 'modern' };
}

const LAYOUTS: readonly SlideLayout[] = ['cover', 'photo', 'feature', 'pair', 'text', 'closing'];

/** A slide's layout, paragraph and facts from the API (unknown layouts are dropped). */
export function slideExtras(s: { layout?: string | null; body?: string | null; facts?: readonly SlideFact[] | null }): { layout?: SlideLayout; body?: string; facts?: SlideFact[] } {
  const layout = LAYOUTS.find((l) => l === s.layout);
  return {
    ...(layout ? { layout } : {}),
    ...(s.body ? { body: s.body } : {}),
    ...(s.facts?.length ? { facts: s.facts.map((f) => ({ label: f.label, value: f.value })) } : {}),
  };
}

/** The colours and title face a deck is drawn with. `accent` is the agent's brand colour (used by the 'brand' palette). */
export function resolveDesign(design: DeckDesign | null | undefined, accent: string | undefined): { palette: Palette; face: Typeface } {
  const p = PALETTES[design?.palette ?? 'brand'] ?? PALETTES.brand;
  return { palette: { ...p, accent: p.accent ?? accent ?? colors.brandDeep }, face: TYPEFACES[design?.type ?? 'modern'] ?? TYPEFACES.modern };
}

/**
 * The layout a slide is drawn with. The first slide is always the template's cover (whatever was
 * moved there in Edit deck); a cover elsewhere, a pair without its second photo or a paragraph
 * layout without a paragraph is drawn as a photo slide.
 */
export function layoutOf(s: { layout?: SlideLayout | null; source2?: unknown; body?: string | null }, index: number): SlideLayout {
  if (index === 0) return 'cover';
  const l = s.layout ?? 'photo';
  if (l === 'cover') return 'photo';
  if (l === 'pair' && !s.source2) return 'photo';
  if ((l === 'feature' || l === 'text') && !s.body) return 'photo';
  return l;
}

/** Colours for the shared layouts (feature, pair, text): Bold draws them on its colour, the rest on the page colour. */
export function surfaceOf(template: TemplateId, p: Palette) {
  return template === 'bold'
    ? { bg: p.accent, ink: p.onAccent, muted: withAlpha(p.onAccent, 0.82), accent: withAlpha(p.onAccent, 0.9) }
    : { bg: p.bg, ink: p.ink, muted: p.muted, accent: p.accent };
}

/** Who sent a deck: the contact section of its Thank you page. */
export type DeckSender = { name: string; email: string; company?: string; phone?: string; website?: string };

/** The contact items under "Get in touch" on the Thank you page, in order. */
export function contactItems(s: DeckSender): { label: string; value: string }[] {
  return [
    { label: 'Email', value: s.email },
    ...(s.phone ? [{ label: 'Phone', value: s.phone }] : []),
    ...(s.website ? [{ label: 'Website', value: s.website }] : []),
  ].filter((i) => i.value);
}

/** "#RRGGBB" + opacity → "rgba(...)". */
export function withAlpha(hex: string, alpha: number) {
  const n = Number.parseInt(hex.replace('#', '').slice(0, 6), 16);
  if (Number.isNaN(n)) return hex;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** "r,g,b" + opacity → "rgba(...)". */
export const shade = (p: Palette, alpha: number) => `rgba(${p.shade},${alpha})`;
