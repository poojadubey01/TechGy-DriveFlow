import { Asset as ExpoAsset } from 'expo-asset';

import { api } from '@/api/client'
import { apiUrl } from '@/api/config';
import type { ApiClientDetail, ApiClientSummary, ApiPhoto } from '@/api/types';

import type { SlideFact, SlideLayout } from './deckDesign';
import { createStore } from './store';

type PhotoKind = 'exterior' | 'interior' | 'night';

/**
 * A photo from Drive (served by the API). It is also a valid expo-image `source`: `{ uri }`.
 * The same photo id always gives the same object, so photos can be compared with ===.
 * `scene`, `night`, `subject`, `caption` and `tags` say what it shows (the API's photo analysis).
 */
export type Asset = {
  readonly id: string;
  readonly uri: string;
  readonly kind: PhotoKind | null;
  readonly name?: string;
  readonly scene?: 'exterior' | 'interior' | 'other' | null;
  readonly night?: boolean | null;
  readonly subject?: string | null;
  readonly caption?: string | null;
  readonly tags?: readonly string[];
};

export type Client = {
  id: string;
  name: string;
  /** Short description ("Luxury villas"). */
  meta: string;
  /** Number of photos in the client's Drive folder. */
  photos: number;
  cover: Asset | null;
  gallery: readonly Asset[];
  decks: number;
  /** README / notes files in the client's Drive folder that Claude reads when it writes decks. */
  notes?: readonly string[];
};

const registry = new Map<string, Asset>();

/** The app's Asset for an API photo (reused while nothing about it changed). */
export function toAsset(p: Pick<ApiPhoto, 'id' | 'url' | 'kind'> & Partial<Pick<ApiPhoto, 'name' | 'scene' | 'night' | 'subject' | 'caption' | 'tags'>>): Asset {
  const uri = apiUrl(p.url);
  const known = registry.get(p.id);
  const labels = { scene: p.scene ?? null, night: p.night ?? null, subject: p.subject ?? null, caption: p.caption ?? null, tags: p.tags ?? [] };
  if (
    known &&
    known.uri === uri &&
    known.kind === p.kind &&
    known.scene === labels.scene &&
    known.night === labels.night &&
    known.subject === labels.subject &&
    known.caption === labels.caption &&
    (known.tags ?? []).join('|') === labels.tags.join('|')
  ) {
    return known;
  }
  const asset: Asset = { id: p.id, uri, kind: p.kind, name: p.name, ...labels };
  registry.set(p.id, asset);
  return asset;
}

const thumbs = new WeakMap<Asset, Asset>();

/**
 * The photo at thumbnail size (320 px), for anything shown smaller than about a third of the
 * screen. The API serves photos at 1600 px by default; Drive originals can be 40 MB.
 * Bundled sample photos are used as they are.
 */
export function thumb<T extends Asset | null>(photo: T): T {
  if (!photo || !/^https?:\/\//.test(photo.uri)) return photo;
  let small = thumbs.get(photo);
  if (!small) {
    small = { ...photo, uri: `${photo.uri}${photo.uri.includes('?') ? '&' : '?'}w=320` };
    thumbs.set(photo, small);
  }
  return small as T;
}

/** A slide's photo when only its id and URL are known (deck slides, client view). */
export function slidePhoto(photoId: string, url: string): Asset {
  const known = registry.get(photoId);
  if (known) return known;
  return toAsset({ id: photoId, url, kind: null });
}

/** A bundled sample photo for previews before any client exists (brand kit, templates). */
export const SAMPLE_PHOTO: Asset = {
  id: 'sample',
  uri: ExpoAsset.fromModule(require('../../assets/images/highrize.jpg')).uri,
  kind: 'exterior',
};

/* ----------------------------------------------------------------- store */

/** Stand-in client for previews when the account has none yet. */
export const SAMPLE_CLIENT = { id: 'sample', name: 'Highrize Villas', meta: 'Luxury villas', photos: 1, cover: SAMPLE_PHOTO, gallery: [SAMPLE_PHOTO], decks: 0 } as const satisfies Client;

type ClientsState = { list: readonly Client[]; status: 'idle' | 'loading' | 'ready' | 'error' };
const store = createStore<ClientsState>({ list: [], status: 'idle' });

function fromApi(s: ApiClientSummary, d?: ApiClientDetail): Client {
  const gallery = (d?.photos ?? []).map(toAsset);
  return { id: s.id, name: s.name, meta: d?.meta ?? s.meta, photos: s.photos, decks: s.decks, cover: s.cover ? toAsset(s.cover) : (gallery[0] ?? null), gallery, notes: (d?.notes ?? []).map((n) => n.name) };
}

let loading: Promise<void> | null = null;

/** Loads every client with its photos (one request for the list, one per client). */
export function loadClients(): Promise<void> {
  if (loading) return loading;
  store.set((s) => ({ ...s, status: s.status === 'ready' ? 'ready' : 'loading' }));
  loading = (async () => {
    try {
      const { clients } = await api<{ clients: ApiClientSummary[] }>('/clients');
      const details = await Promise.all(clients.map((c) => api<ApiClientDetail>(`/clients/${c.id}`)));
      store.set({ list: clients.map((c, i) => fromApi(c, details[i])), status: 'ready' });
    } catch (e) {
      store.set((s) => ({ ...s, status: s.status === 'ready' ? 'ready' : 'error' }));
      throw e;
    } finally {
      loading = null;
    }
  })();
  return loading;
}

/** Updates a client's deck count after a deck is made or deleted (no reload needed). */
export function bumpClientDecks(clientId: string, by: number) {
  store.set((s) => ({ ...s, list: s.list.map((c) => (c.id === clientId ? { ...c, decks: Math.max(0, c.decks + by) } : c)) }));
}

export function resetClients() {
  registry.clear();
  store.reset();
}

export function useClients(): readonly Client[] {
  return store.use((s) => s.list);
}

export function useClientsStatus() {
  return store.use((s) => s.status);
}

const first = (id: string | string[] | undefined) => (Array.isArray(id) ? id[0] : id);

/** Exact lookup in the loaded clients: undefined when it doesn't match (show "not found"). */
export function findClient(id: string | string[] | undefined): Client | undefined {
  const key = first(id);
  return store.get().list.find((c) => c.id === key);
}

/** A client with photos for previews (brand kit, templates): the first real one, else a sample. */
export function useSampleClient(): Client {
  return useClients().find((c) => c.gallery.length > 0) ?? SAMPLE_CLIENT;
}

/** Same as findClient, and re-renders when the clients load or change. */
export function useClient(id: string | string[] | undefined): Client | undefined {
  const key = first(id);
  return useClients().find((c) => c.id === key);
}

/* ---------------------------------------------------- deck-building rules */

export const deckTypes = ['Portfolio', 'Proposal', 'Moodboard'] as const;
export type DeckType = (typeof deckTypes)[number];

export const photoChoices = ['Best of everything', 'Exteriors', 'Interiors', 'Night renders'] as const;

const CHOICE_KIND: Record<string, { kind: PhotoKind; label: string; one: string }> = {
  Exteriors: { kind: 'exterior', label: 'exterior photos', one: 'exterior photo' },
  Interiors: { kind: 'interior', label: 'interior photos', one: 'interior photo' },
  'Night renders': { kind: 'night', label: 'night photos', one: 'night photo' },
};

/** True for the answers the chat offers as buttons: those are answered on the phone, instantly. */
export const isPhotoChoiceButton = (choice: string) => (photoChoices as readonly string[]).includes(choice);

/** Reads a typed answer like "pool and garden" or "the kitchen" as a kind of photo. */
function kindFromText(text: string): PhotoKind | null {
  const t = text.toLowerCase();
  if (/\b(night|evening|dusk|lit|lights?)\b/.test(t)) return 'night';
  if (/\b(interiors?|inside|indoors?|living|kitchens?|dining|bed(room)?s?|suites?|lobby|rooms?|bath(room)?s?)\b/.test(t)) return 'interior';
  if (/\b(exteriors?|outside|outdoors?|fa[cç]ades?|pools?|gardens?|elevations?|front|aerial|views?|buildings?)\b/.test(t)) return 'exterior';
  return null;
}

/** Inside or outside; photos without a scene go by their kind (a night shot counts as outside). */
function sceneOf(a: Asset): 'exterior' | 'interior' | 'other' | null {
  if (a.scene) return a.scene;
  if (a.kind === 'interior') return 'interior';
  return a.kind ? 'exterior' : null;
}
const isNight = (a: Asset) => a.night ?? a.kind === 'night';
const matchesKind = (a: Asset, kind: PhotoKind) => (kind === 'night' ? isNight(a) && sceneOf(a) !== 'other' : sceneOf(a) === kind);

const STOP = new Set(['a', 'an', 'and', 'the', 'of', 'with', 'for', 'some', 'show', 'only', 'just', 'use', 'photos', 'photo', 'pictures', 'picture', 'pics', 'shots', 'shot', 'images', 'image', 'me', 'please', 'all', 'any', 'in', 'on', 'or']);
const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/\.(jpe?g|png|webp|heic)$/, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => w.replace(/(ies)$/, 'y').replace(/([^s])s$/, '$1'));

/** Photos whose labels mention the words of a typed answer, best matches first. */
function matchWords(photos: readonly Asset[], text: string): Asset[] {
  const wanted = new Set(words(text));
  if (!wanted.size) return [];
  return photos
    .map((a) => {
      const has = new Set(words([a.subject ?? '', a.caption ?? '', ...(a.tags ?? []), a.name ?? ''].join(' ')));
      return { a, hits: [...wanted].filter((w) => has.has(w)).length };
    })
    .filter((x) => x.hits > 0)
    .sort((x, y) => y.hits - x.hits)
    .map((x) => x.a);
}

/** Fewest photos a deck is built from when the client has more (a kind with fewer is used as it is). */
export const MIN_DECK_PHOTOS = 3;

const ALL_NOTE = 'so here are all the photos. Remove any you don’t want.';

/**
 * The photos the assistant proposes for an answer to "which photos?", by what each photo shows.
 * A kind returns only that kind, never others: "Exteriors" is every outside view (daytime first,
 * then night), "Interiors" only rooms. With fewer than MIN_DECK_PHOTOS the slides repeat them (and
 * `note` says so); with none, all photos come back for the user to trim. Typed words narrow by what
 * the photos show. Same rules as the API's POST /clients/:id/pick-photos, run here so the buttons
 * answer instantly.
 */
export function pickPhotos(client: Client, choice: string): { photos: Asset[]; note?: string } {
  const gallery = client.gallery;
  if (choice === 'Best of everything') return { photos: [...gallery] };
  const button = CHOICE_KIND[choice];
  const typed = button ? null : kindFromText(choice);
  if (!button && !typed) {
    const byWords = matchWords(gallery, choice);
    if (byWords.length) return { photos: byWords };
    return { photos: [...gallery], note: `I couldn’t match “${choice}” to your photos, ${ALL_NOTE}` };
  }
  const kind = button?.kind ?? typed!;
  const label = button ?? { label: 'matching photos', one: 'matching photo' };
  let match = gallery.filter((a) => matchesKind(a, kind));
  if (!button) {
    const narrowed = matchWords(match, choice);
    if (narrowed.length) match = narrowed;
  } else if (kind === 'exterior') {
    match = [...match.filter((a) => !isNight(a)), ...match.filter((a) => isNight(a))];
  }
  if (match.length === 0) return { photos: [...gallery], note: `I couldn’t find any ${label.label} for this client, ${ALL_NOTE}` };
  if (match.length < MIN_DECK_PHOTOS) {
    return { photos: match, note: `I found only ${match.length} ${match.length === 1 ? label.one : label.label}, so the slides will repeat ${match.length === 1 ? 'it' : 'them'}.` };
  }
  return { photos: match };
}

/**
 * Photos for any answer to "which photos?". The buttons are answered on the phone; typed answers
 * ("the pool and the garden") go to the API, which reads them with Claude against what each photo
 * shows. Offline, or when the API can't tell, the phone's rules answer.
 */
export async function pickPhotosFor(client: Client, choice: string): Promise<{ photos: Asset[]; note?: string }> {
  if (choice === 'Best of everything' || isPhotoChoiceButton(choice)) return pickPhotos(client, choice);
  try {
    const res = await api<{ photos: ApiPhoto[]; note: string | null }>(`/clients/${client.id}/pick-photos`, { method: 'POST', body: { choice }, timeoutMs: 20_000 });
    if (res.photos.length) return { photos: res.photos.map((p) => toAsset(p)), note: res.note ?? undefined };
  } catch {
    // Offline or an older API: fall through to the phone's rules.
  }
  return pickPhotos(client, choice);
}
export const slideChoices = ['8 slides', '12 slides', '15 slides'] as const;

/** Slide counts a deck can have (typed answers and route params are checked against this). */
export const SLIDES_MIN = 4;
export const SLIDES_MAX = 40;

/** Parses a positive slide count from a route param, clamped to a sane range. */
export function parseSlides(value: string | string[] | undefined, fallback = 12): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) && n >= SLIDES_MIN && n <= SLIDES_MAX ? n : fallback;
}

/** A slide count typed in the chat ("10", "10 slides", "make it 10"); null if it isn't a usable number. */
export function typedSlides(text: string): number | null {
  const n = Number.parseInt(text.match(/\d+/)?.[0] ?? '', 10);
  return Number.isFinite(n) && n >= SLIDES_MIN && n <= SLIDES_MAX ? n : null;
}

/** Slide titles by what the photo shows (the API uses the same list when it builds a deck). */
const KIND_TITLES: Record<PhotoKind, readonly string[]> = {
  exterior: ['Arrival and first impressions', 'Set among green open spaces', 'Architecture that ages well', 'Outdoor spaces to unwind', 'A place to come home to'],
  interior: ['Living spaces that open up', 'Made for long family dinners', 'Calm, light-filled bedrooms', 'A kitchen built for hosting', 'Finishes chosen with care'],
  night: ['Evenings at home', 'Lit up after dark', 'Quiet nights, warm light'],
};

export type DeckSlide = {
  source: Asset;
  title: string;
  /** A line under the title, written by Claude when it wrote the deck. */
  caption?: string;
  /** The photo was removed from Drive. */
  missing?: boolean;
  /** How Claude laid the slide out (none = cover first, photo elsewhere; see data/deckDesign.ts). */
  layout?: SlideLayout;
  /** The second photo of a 'pair' slide. */
  source2?: Asset;
  /** The paragraph of a 'feature' or 'text' slide. */
  body?: string;
  /** Facts on a 'text' slide ("48 villas" / "Homes"). */
  facts?: SlideFact[];
};

/** How many different photos a deck's slides show (a pair slide shows two). */
export function photosIn(slides: readonly DeckSlide[]): number {
  return new Set(slides.flatMap((s) => (s.source2 ? [s.source.id, s.source2.id] : [s.source.id]))).size;
}

/** "Luxury villas · 3 photos", or just "3 photos" when the client has no description. */
export function clientLine(client: Pick<Client, 'meta' | 'photos'>) {
  const photos = `${client.photos} ${client.photos === 1 ? 'photo' : 'photos'}`;
  return client.meta.trim() ? `${client.meta.trim()} · ${photos}` : photos;
}

/** Default name for a new deck, e.g. "Residential tower proposal". */
export function coverTitle(client: Pick<Client, 'name' | 'meta'>, type: string) {
  const base = client.meta.trim() ? client.meta.trim().replace(/s$/, '') : client.name;
  return `${base} ${type.toLowerCase()}`;
}

/**
 * `count` slides cycling through `photos` (for previews; real decks are built by the API). The
 * cover gets `cover`; every other slide gets a title that matches what its photo shows.
 */
export function buildSlides(photos: readonly Asset[], count: number, cover: string): DeckSlide[] {
  if (photos.length === 0) return [];
  const used: Record<PhotoKind, number> = { exterior: 0, interior: 0, night: 0 };
  return Array.from({ length: count }, (_, i) => {
    const source = photos[i % photos.length]!;
    if (i === 0) return { source, title: cover };
    const kind = source.kind ?? 'exterior';
    const list = KIND_TITLES[kind];
    return { source, title: list[used[kind]++ % list.length]! };
  });
}
