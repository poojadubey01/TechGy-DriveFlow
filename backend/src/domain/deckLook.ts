import type { DeckDesign, PaletteId, TypefaceId } from './catalog.js';

/*
 * The colours and title fonts of a deck's design, for files made on the server (the PowerPoint
 * download). Same values as the app's frontend/src/data/deckDesign.ts: keep the two in step.
 */

export type Palette = {
  /** Page colour of the framed layouts. */
  bg: string;
  /** Titles on `bg`. */
  ink: string;
  /** Captions and paragraphs on `bg`. */
  muted: string;
  /** Eyebrows, rules and numbers on `bg`; the page colour of Bold. */
  accent: string;
  /** Text on `accent`. */
  onAccent: string;
  /** Hairlines on `bg`. */
  line: string;
  /** The wash over photos (the Classic fade, the Thank you page). */
  shade: string;
};

/** 'brand' takes the agent's brand colour as its accent. */
const PALETTES: Record<PaletteId, Omit<Palette, 'accent'> & { accent: string | null }> = {
  brand: { bg: '#FFFFFF', ink: '#12152A', muted: '#62677C', accent: null, onAccent: '#FFFFFF', line: '#E4E7F0', shade: '#141E78' },
  ivory: { bg: '#F7F3EC', ink: '#2B241C', muted: '#6B6054', accent: '#84603A', onAccent: '#FFFFFF', line: '#E4DCCD', shade: '#261C12' },
  stone: { bg: '#F0F0EA', ink: '#1D2A23', muted: '#59635C', accent: '#2F5D46', onAccent: '#FFFFFF', line: '#DCDDD3', shade: '#101E17' },
  midnight: { bg: '#121826', ink: '#F4EFE6', muted: '#B3AC9F', accent: '#C9A45C', onAccent: '#121826', line: '#2A3245', shade: '#080B14' },
  sand: { bg: '#F6EEE5', ink: '#2F231D', muted: '#6E5A4D', accent: '#A9502F', onAccent: '#FFFFFF', line: '#E6D8C9', shade: '#2A160C' },
  mist: { bg: '#EDF1F5', ink: '#14223A', muted: '#53617A', accent: '#1F3B63', onAccent: '#FFFFFF', line: '#D6DEE7', shade: '#0A1426' },
  porcelain: { bg: '#FAFAF7', ink: '#1B1B1A', muted: '#5F5F5A', accent: '#33332F', onAccent: '#FFFFFF', line: '#E5E5DF', shade: '#0E0E0E' },
};

/** Title fonts by typeface, as Google Slides and PowerPoint name them. Body text is Plus Jakarta Sans. */
export type Face = { font: string; bold: boolean; scale: number };
const FACES: Record<TypefaceId, Face> = {
  modern: { font: 'Plus Jakarta Sans', bold: true, scale: 1 },
  classic: { font: 'Playfair Display', bold: false, scale: 1.02 },
  luxe: { font: 'Cormorant Garamond', bold: true, scale: 1.16 },
};
export const BODY_FONT = 'Plus Jakarta Sans';

/** The brand look's accent when the brand kit is off. */
const DEFAULT_ACCENT = '#0022FF';

/** The palette and title face a deck is drawn with. `accent` = the agent's brand colour (for the 'brand' palette). */
export function deckLook(design: DeckDesign | null | undefined, accent: string | null): { palette: Palette; face: Face } {
  const p = PALETTES[design?.palette ?? 'brand'] ?? PALETTES.brand;
  return { palette: { ...p, accent: p.accent ?? accent ?? DEFAULT_ACCENT }, face: FACES[design?.type ?? 'modern'] ?? FACES.modern };
}
