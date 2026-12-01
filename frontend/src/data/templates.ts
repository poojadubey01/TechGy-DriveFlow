import { useEffect } from 'react';

import { api } from '@/api/client';
import type { ApiDeckDetail, ApiTemplates } from '@/api/types';
import { showSaveFailed } from '@/lib/confirm';

import { getDeck, patchDeck, upsertDeck, useDecks } from './app';
import { setSettings, useSettings } from './settings';
import { createStore } from './store';

/**
 * The layouts this app can draw (app preview, client view and PDF). The list people choose from comes
 * from the API (GET /templates, the same list Claude picks from when it writes a deck); this copy is
 * only used until that loads, or when the API can't be reached.
 */
export const templates = [
  {
    id: 'classic',
    name: 'Classic',
    blurb: 'Full photo with a soft blue fade and the title at the bottom',
    bestFor: 'Any deck. Lets big exterior, aerial and pool photos fill the page; the safe choice for a first send.',
  },
  {
    id: 'editorial',
    name: 'Editorial',
    blurb: 'White frame with a magazine-style title under the photo',
    bestFor: 'Interiors, design details and calm, premium homes. A quiet magazine feel with short titles.',
  },
  {
    id: 'split',
    name: 'Split',
    blurb: 'Photo beside a clean text panel with big page numbers',
    bestFor: 'Proposals with more to say on each slide: room for a longer title and a caption beside the photo.',
  },
  {
    id: 'bold',
    name: 'Bold',
    blurb: 'Photo over a band in your brand colour',
    bestFor: 'Launches, night renders and towers. Strong brand colour that stands out on a phone.',
  },
] as const;

export type TemplateId = (typeof templates)[number]['id'];
export type Template = { id: TemplateId; name: string; blurb: string; bestFor: string };

export function isTemplateId(v: unknown): v is TemplateId {
  return templates.some((t) => t.id === v);
}

type TemplatesState = { list: readonly Template[]; ai: boolean; loaded: boolean };
const store = createStore<TemplatesState>({ list: templates, ai: false, loaded: false });
let loading: Promise<void> | null = null;

/** Loads the templates from the API once. Templates this version of the app can't draw are left out. */
export function loadTemplates(): Promise<void> {
  loading ??= api<ApiTemplates>('/templates')
    .then((r) => {
      const list = r.templates.flatMap((t): Template[] => {
        if (!isTemplateId(t.id)) return [];
        const local = templates.find((x) => x.id === t.id)!;
        return [{ id: t.id, name: t.name || local.name, blurb: t.blurb || local.blurb, bestFor: t.bestFor || local.bestFor }];
      });
      store.set({ list: list.length ? list : templates, ai: r.ai, loaded: true });
    })
    .catch(() => {
      // Keep the built-in list; try again the next time a screen needs it.
      loading = null;
    });
  return loading;
}

/** The templates from the API (the built-in list until it loads), and whether Claude can choose one. */
export function useTemplates(): { list: readonly Template[]; ai: boolean } {
  const s = store.use();
  useEffect(() => {
    if (!s.loaded) void loadTemplates();
  }, [s.loaded]);
  return { list: s.list, ai: s.ai };
}

export function getTemplate(id: string | undefined): Template {
  return store.get().list.find((t) => t.id === id) ?? templates.find((t) => t.id === id) ?? templates[0];
}

/** Template for new decks (a Profile setting). */
export function setDefaultTemplate(id: TemplateId) {
  setSettings({ defaultTemplate: id });
}

/** Changes a deck's template right away and saves it. */
export function setDeckTemplate(deckId: string, id: TemplateId) {
  const before = getDeck(deckId)?.template;
  patchDeck(deckId, { template: id });
  api<ApiDeckDetail>(`/decks/${deckId}`, { method: 'PATCH', body: { template: id } })
    .then((d) => upsertDeck(d))
    .catch((e) => {
      if (before) patchDeck(deckId, { template: before });
      showSaveFailed(e);
    });
}

export function useDefaultTemplate(): TemplateId {
  return useSettings().defaultTemplate;
}

/** The deck's template, or the default when the deck isn't loaded. */
export function useDeckTemplate(deckId: string): TemplateId {
  const deck = useDecks().find((d) => d.id === deckId);
  const fallback = useDefaultTemplate();
  return deck?.template ?? fallback;
}
