import type { PhotoKind } from './catalog.js';

/** What a photo shows: outside, inside, or something else (a floor plan, map or logo). */
export const PHOTO_SCENES = ['exterior', 'interior', 'other'] as const;
export type PhotoScene = (typeof PHOTO_SCENES)[number];

/** A photo's labels as stored (any field can be missing on photos that haven't been analysed). */
export type PhotoLabels = {
  kind: string | null;
  scene?: string | null;
  night?: boolean | null;
  subject?: string | null;
  caption?: string | null;
  tags?: readonly string[] | null;
  name?: string;
};

/** Labels from the photo analysis, before they are stored. */
export type Analysis = { scene: PhotoScene; night: boolean; subject: string | null; caption: string | null; tags: string[] };

/** Inside or outside. Photos analysed before scenes existed fall back to their kind (a night shot = outside). */
export function sceneOf(p: PhotoLabels): PhotoScene | null {
  if (p.scene === 'exterior' || p.scene === 'interior' || p.scene === 'other') return p.scene;
  if (p.kind === 'interior') return 'interior';
  if (p.kind === 'exterior' || p.kind === 'night') return 'exterior';
  return null;
}

export const isNight = (p: PhotoLabels) => p.night ?? p.kind === 'night';

/** Whether a photo belongs to a kind: exteriors are every outside view (day or night), night = any night shot. */
export function matchesKind(p: PhotoLabels, kind: PhotoKind) {
  return kind === 'night' ? isNight(p) && sceneOf(p) !== 'other' : sceneOf(p) === kind;
}

/** The single kind used for slide titles and covers. */
export function kindOf(a: Pick<Analysis, 'scene' | 'night'>): PhotoKind | null {
  if (a.scene === 'other') return null;
  return a.night ? 'night' : a.scene;
}

/** Words that describe what a real-estate photo shows, as they appear in file names and descriptions. */
const SUBJECTS: readonly { words: RegExp; subject: string; scene: PhotoScene; tags: string[] }[] = [
  { words: /\b(pools?|swimming)\b/, subject: 'swimming pool', scene: 'exterior', tags: ['pool', 'water', 'amenity'] },
  { words: /\b(gardens?|lawns?|landscap\w*|greens?|park)\b/, subject: 'garden', scene: 'exterior', tags: ['garden', 'green'] },
  { words: /\b(aerial|drone|birds? ?eye)\b/, subject: 'aerial view', scene: 'exterior', tags: ['aerial', 'view'] },
  { words: /\b(fa[cç]ades?|elevations?|front|entrance|gate)\b/, subject: 'front facade', scene: 'exterior', tags: ['facade', 'entrance'] },
  { words: /\b(balcon(y|ies)|terraces?|decks?|patio)\b/, subject: 'terrace', scene: 'exterior', tags: ['terrace', 'outdoor'] },
  { words: /\b(clubhouse|club|gym|amenit(y|ies))\b/, subject: 'amenities', scene: 'exterior', tags: ['amenity', 'clubhouse'] },
  { words: /\b(living|lounge|family room)\b/, subject: 'living room', scene: 'interior', tags: ['living room', 'lounge'] },
  { words: /\bdining\b/, subject: 'dining area', scene: 'interior', tags: ['dining'] },
  { words: /\bkitchens?\b/, subject: 'kitchen', scene: 'interior', tags: ['kitchen'] },
  { words: /\b(bed(room)?s?|suites?|master)\b/, subject: 'bedroom', scene: 'interior', tags: ['bedroom'] },
  { words: /\b(bath(room)?s?|washrooms?|toilets?)\b/, subject: 'bathroom', scene: 'interior', tags: ['bathroom'] },
  { words: /\b(lobby|foyer|reception)\b/, subject: 'lobby', scene: 'interior', tags: ['lobby'] },
  { words: /\b(floor ?plans?|layouts?|site ?plan|maps?|location)\b/, subject: 'floor plan', scene: 'other', tags: ['plan'] },
];

const NIGHT = /\b(night|evening|dusk|twilight|lit|lights?)\b/;
const INSIDE = /\b(interiors?|inside|indoors?|rooms?)\b/;
const OUTSIDE = /\b(exteriors?|outside|outdoors?|views?|buildings?|villas?|towers?|homes?|houses?)\b/;

const normalize = (text: string) => text.toLowerCase().replace(/\.(jpe?g|png|webp|heic|gif|tiff?)$/i, '').replace(/[_\-.]+/g, ' ');

/**
 * Labels a photo from its file name and Drive description only (no AI). Used at every sync, and as
 * the fallback when Claude isn't configured or can't be reached. Null when the words say nothing.
 */
export function rulesAnalysis(name: string, description = ''): Analysis | null {
  const t = normalize(`${description} ${name}`);
  const hit = SUBJECTS.find((s) => s.words.test(t));
  const night = NIGHT.test(t);
  const scene: PhotoScene | null = hit?.scene ?? (INSIDE.test(t) ? 'interior' : OUTSIDE.test(t) || night ? 'exterior' : null);
  if (!scene) return null;
  const tags = [...(hit?.tags ?? []), ...(night ? ['night'] : []), scene === 'other' ? 'plan' : scene];
  return { scene, night, subject: hit?.subject ?? null, caption: null, tags: [...new Set(tags)] };
}

const STOP = new Set(['a', 'an', 'and', 'the', 'of', 'with', 'for', 'some', 'show', 'only', 'just', 'use', 'photos', 'photo', 'pictures', 'picture', 'pics', 'shots', 'shot', 'images', 'image', 'me', 'please', 'all', 'any', 'in', 'on', 'or']);
const stem = (w: string) => w.replace(/(ies)$/, 'y').replace(/([^s])s$/, '$1');
const tokens = (text: string) => normalize(text).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

/**
 * Photos whose labels mention the words of a typed request ("pool and garden", "the kitchen"),
 * best matches first. Empty when nothing matches.
 */
export function matchWords<T extends PhotoLabels>(gallery: readonly T[], request: string): T[] {
  const wanted = new Set(tokens(request));
  if (!wanted.size) return [];
  return gallery
    .map((p) => {
      const words = new Set(tokens([p.subject ?? '', p.caption ?? '', ...(p.tags ?? []), p.name ?? ''].join(' ')));
      return { p, hits: [...wanted].filter((w) => words.has(w)).length };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .map((x) => x.p);
}
