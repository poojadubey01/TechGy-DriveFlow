import type { SlideRow } from '../db/schema.js';
import { CLOSING_TITLE, MIN_DECK_PHOTOS, type PhotoKind } from './catalog.js';
import { isNight, matchesKind, matchWords, type PhotoLabels } from './photoLabels.js';

/** What the deck builder needs to know about a photo: its id and labels (kind, scene, tags…). */
export type PhotoInfo = PhotoLabels & { id: string };

/** Reads text like "pool and garden", "the kitchen" or a file name as a kind of photo. */
export function kindFromText(text: string): { kind: PhotoKind; label: string } | null {
  const t = text.toLowerCase().replace(/[_\-.]+/g, ' ');
  if (/\b(night|evening|dusk|lit|lights?)\b/.test(t)) return { kind: 'night', label: 'night shots' };
  if (/\b(interiors?|inside|indoors?|living|kitchens?|dining|bed(room)?s?|suites?|lobby|rooms?|bath(room)?s?)\b/.test(t)) return { kind: 'interior', label: 'interiors' };
  if (/\b(exteriors?|outside|outdoors?|fa[cç]ades?|pools?|gardens?|elevations?|front|aerial|views?|buildings?)\b/.test(t)) return { kind: 'exterior', label: 'exterior shots' };
  return null;
}

const CHOICE_KIND: Record<string, { kind: PhotoKind; label: string; one: string }> = {
  Exteriors: { kind: 'exterior', label: 'exterior photos', one: 'exterior photo' },
  Interiors: { kind: 'interior', label: 'interior photos', one: 'interior photo' },
  'Night renders': { kind: 'night', label: 'night photos', one: 'night photo' },
};

/** True for the answers the chat offers as buttons ("Exteriors", "Best of everything"…). */
export const isPhotoChoiceButton = (choice: string) => choice === 'Best of everything' || choice in CHOICE_KIND;

const ALL_NOTE = 'so here are all the photos. Remove any you don’t want.';

/**
 * The photos to propose for an answer to "which photos?", using each photo's labels (from the photo
 * analysis). A kind returns only photos of that kind, never others: "Exteriors" is every outside view
 * (daytime first, then night), "Interiors" only rooms. With fewer than MIN_DECK_PHOTOS the deck repeats
 * them, and `note` says so; with none, all photos come back for the user to trim. Typed words
 * ("pool and garden") narrow by what the photos show. Same rules as the app.
 */
export function pickPhotos<T extends PhotoInfo>(gallery: readonly T[], choice: string): { photos: T[]; note?: string } {
  if (choice === 'Best of everything') return { photos: [...gallery] };
  const button = CHOICE_KIND[choice];
  const typed = button ? null : kindFromText(choice);
  if (!button && !typed) {
    const byWords = matchWords(gallery, choice);
    if (byWords.length) return { photos: byWords };
    return { photos: [...gallery], note: `I couldn’t match “${choice}” to your photos, ${ALL_NOTE}` };
  }
  const kind = (button ?? typed)!.kind;
  const label = button ?? { label: 'matching photos', one: 'matching photo' };
  let match = gallery.filter((p) => matchesKind(p, kind));
  // Typed words narrow within the kind ("the pool" → the pool shots, not every exterior).
  if (!button) {
    const narrowed = matchWords(match, choice);
    if (narrowed.length) match = narrowed;
  } else if (kind === 'exterior') {
    match = [...match.filter((p) => !isNight(p)), ...match.filter((p) => isNight(p))];
  }
  if (match.length === 0) return { photos: [...gallery], note: `I couldn’t find any ${label.label} for this client, ${ALL_NOTE}` };
  if (match.length < MIN_DECK_PHOTOS) {
    return { photos: match, note: `I found only ${match.length} ${match.length === 1 ? label.one : label.label}, so the slides will repeat ${match.length === 1 ? 'it' : 'them'}.` };
  }
  return { photos: match };
}

/** Slide titles by what the photo shows. Neutral wording, so they fit villas, towers and townships. */
const KIND_TITLES: Record<PhotoKind, readonly string[]> = {
  exterior: ['Arrival and first impressions', 'Set among green open spaces', 'Architecture that ages well', 'Outdoor spaces to unwind', 'A place to come home to'],
  interior: ['Living spaces that open up', 'Made for long family dinners', 'Calm, light-filled bedrooms', 'A kitchen built for hosting', 'Finishes chosen with care'],
  night: ['Evenings at home', 'Lit up after dark', 'Quiet nights, warm light'],
};

const asKind = (k: string | null): PhotoKind => (k === 'interior' || k === 'night' ? k : 'exterior');

/** Default name for a new deck, e.g. "Residential tower proposal" (or "Highrize Villas proposal"). */
export function coverTitle(client: { name: string; meta: string }, type: string) {
  const base = client.meta.trim() ? client.meta.trim().replace(/s$/, '') : client.name;
  return `${base} ${type.toLowerCase()}`;
}

/**
 * `count` slides cycling through `photos`. The cover gets `cover` (the deck's name); every other
 * slide gets a title that matches what its photo shows; the last is the Thank you page (over the
 * cover photo), where the app shows the agent's contact details.
 */
export function buildSlides(photos: readonly PhotoInfo[], count: number, cover: string): SlideRow[] {
  if (photos.length === 0) return [];
  const used: Record<PhotoKind, number> = { exterior: 0, interior: 0, night: 0 };
  return Array.from({ length: count }, (_, i) => {
    const photo = photos[i % photos.length]!;
    if (i === 0) return { photoId: photo.id, title: cover };
    if (i === count - 1) return { photoId: photos[0]!.id, title: CLOSING_TITLE, layout: 'closing' };
    const kind = asKind(photo.kind);
    const list = KIND_TITLES[kind];
    return { photoId: photo.id, title: list[used[kind]++ % list.length]! };
  });
}

/** "Title", "Title 2", "Title 3"… the first name not already used for this client. */
export function uniqueTitle(wanted: string, taken: ReadonlySet<string>) {
  let title = wanted;
  for (let n = 2; taken.has(title); n++) title = `${wanted} ${n}`;
  return title;
}
