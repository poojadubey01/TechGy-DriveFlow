import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

import { DECK_TYPES, PHOTO_CHOICES, SLIDES_MAX, SLIDES_MIN, TEMPLATE_IDS, TEMPLATES } from '../domain/catalog.js';
import { kindFromText } from '../domain/slides.js';

export type AssistantClient = { id: string; name: string; meta: string };
export type UnderstandInput = {
  text: string;
  clients: readonly AssistantClient[];
  taggedClientId?: string | null;
  /** Every client tagged with @ (the chat can tag several). */
  taggedClientIds?: readonly string[];
};

/** Most decks one request can make at once (clients x photo sets). */
export const MAX_BATCH_CLIENTS = 6;
export const MAX_BATCH_CHOICES = 4;

/** What the chat understood from a typed request. Null = not said (the chat asks for it). */
export type Understanding = {
  source: 'ai' | 'rules';
  /** The first of `clientIds` (older apps read only this). */
  clientId: string | null;
  /** Every client the request is for: one deck each. */
  clientIds: string[];
  deckType: (typeof DECK_TYPES)[number] | null;
  slides: number | null;
  /** The first of `photoChoices` (older apps read only this). */
  photoChoice: string | null;
  /** Each a PHOTO_CHOICES entry or the person's own words ("pool and garden"); each set makes its own deck. */
  photoChoices: string[];
  /** A template id, or 'auto' when the agent asks DriveFlow to choose. */
  template: (typeof TEMPLATE_IDS)[number] | 'auto' | null;
  /** A short, friendly answer to show in the chat. */
  reply: string;
};

export interface Assistant {
  understand(input: UnderstandInput): Promise<Understanding>;
}

/* ------------------------------------------------------- shared clean-up */

/** What a reader found, before the clean-up. */
type Raw = Omit<Understanding, 'source' | 'clientId' | 'photoChoice'>;

/** Keeps only what's valid for this account: real client ids, a slide count in range, known choices. */
function clean(raw: Raw, input: UnderstandInput, source: Understanding['source']): Understanding {
  const known = new Set(input.clients.map((c) => c.id));
  const clientIds = [...new Set(raw.clientIds.filter((id) => known.has(id)))].slice(0, MAX_BATCH_CLIENTS);
  const slides = raw.slides !== null && Number.isInteger(raw.slides) && raw.slides >= SLIDES_MIN && raw.slides <= SLIDES_MAX ? raw.slides : null;
  const choices = raw.photoChoices
    .map((c) => c.trim().slice(0, 80))
    .filter(Boolean)
    .map((c) => PHOTO_CHOICES.find((k) => k.toLowerCase() === c.toLowerCase()) ?? c);
  const photoChoices = [...new Map(choices.map((c) => [c.toLowerCase(), c] as const)).values()].slice(0, MAX_BATCH_CHOICES);
  return {
    source,
    clientId: clientIds[0] ?? null,
    clientIds,
    deckType: raw.deckType,
    slides,
    photoChoice: photoChoices[0] ?? null,
    photoChoices,
    template: raw.template,
    reply: raw.reply.trim().slice(0, 400) || 'Got it.',
  };
}

/** Tagged clients from either field. */
const taggedOf = (input: UnderstandInput) => [...new Set([...(input.taggedClientIds ?? []), ...(input.taggedClientId ? [input.taggedClientId] : [])])];

/* ----------------------------------------------------- rule-based reader */

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
const STOP = new Set(['the', 'villas', 'villa', 'homes', 'group', 'and', 'for', 'of']);

/**
 * Reads a request without an AI model: client names (or an @mention), deck type, a slide count,
 * a photo kind and a template name. Used when no AI key is set, and whenever the AI call fails.
 */
export class RulesAssistant implements Assistant {
  async understand(input: UnderstandInput): Promise<Understanding> {
    const text = input.text;
    const t = text.toLowerCase();
    const tw = new Set(words(text));

    // Clients: every full name in the text, else one distinctive word of a name, else the tagged clients.
    let clientIds = input.clients
      .map((c) => ({ id: c.id, at: t.indexOf(c.name.toLowerCase()) }))
      .filter((x) => x.at >= 0)
      .sort((a, b) => a.at - b.at)
      .map((x) => x.id);
    if (!clientIds.length) {
      const scored = input.clients
        .map((c) => ({ c, hits: words(c.name).filter((w) => !STOP.has(w) && w.length > 2 && tw.has(w)).length }))
        .filter((x) => x.hits > 0)
        .sort((a, b) => b.hits - a.hits);
      if (scored.length === 1 || (scored[0] && scored[1] && scored[0].hits > scored[1].hits)) clientIds = [scored[0]!.c.id];
    }
    if (!clientIds.length) clientIds = taggedOf(input);

    const deckType = DECK_TYPES.find((d) => new RegExp(`\\b${d.toLowerCase()}s?\\b`).test(t)) ?? (/\bmood ?boards?\b/.test(t) ? 'Moodboard' : null);
    const n = /\b(\d{1,2})\s*(?:-|\s)?(?:slides?|pages?)\b/.exec(t) ?? /\b(?:slides?|pages?)\s*[:=]?\s*(\d{1,2})\b/.exec(t);
    const slides = n ? Number(n[1]) : null;
    const named = TEMPLATES.find((tp) => new RegExp(`\\b${tp.id}\\b`).test(t))?.id ?? null;
    // "you choose the template", "any template", "pick the best look": DriveFlow chooses.
    const auto = /\b(you|ai)\s+(choose|pick|decide)\b|\b(any|best)\s+(template|design|layout|look)\b/.test(t);
    const template = named ?? (auto ? 'auto' : null);

    // Photo sets in the order they're named. Several only when several decks are asked for
    // ("interiors and exteriors portfolios", "a deck each"); otherwise the first.
    const sets = [
      { choice: 'Best of everything', re: /\b(best(?!\s+(?:template|design|layout|look))|everything|all (?:the )?photos)\b/ },
      { choice: 'Night renders', re: /\b(night|evening|dusk)\b/ },
      { choice: 'Interiors', re: /\b(interiors?|inside|indoors?)\b/ },
      { choice: 'Exteriors', re: /\b(exteriors?|outside|outdoors?)\b/ },
    ]
      .map((x) => ({ choice: x.choice, at: t.search(x.re) }))
      .filter((x) => x.at >= 0)
      .sort((a, b) => a.at - b.at)
      .map((x) => x.choice);
    const several = /\b(portfolios|proposals|moodboards|mood boards|decks|each|separate)\b/.test(t);
    let photoChoices = several ? sets : sets.slice(0, 1);
    if (!photoChoices.length) {
      const kind = kindFromText(text)?.kind;
      const choice = kind === 'exterior' ? 'Exteriors' : kind === 'interior' ? 'Interiors' : kind === 'night' ? 'Night renders' : null;
      photoChoices = choice ? [choice] : [];
    }

    const names = clientIds.map((id) => input.clients.find((c) => c.id === id)?.name).filter((x): x is string => !!x);
    const what = deckType ? deckType.toLowerCase() : 'deck';
    const count = Math.max(1, names.length) * Math.max(1, photoChoices.length);
    const reply = names.length
      ? count > 1
        ? `Got it: ${count} ${what}s for ${names.join(' and ')}.`
        : `Got it: a ${what} for ${names[0]}.`
      : input.clients.length
        ? 'Who is this deck for? Type @ to tag a client.'
        : 'Connect Google Drive first, so I can see your clients.';
    return clean({ clientIds, deckType, slides, photoChoices, template, reply }, input, 'rules');
  }
}

/* ------------------------------------------------------------- Claude */

const UnderstoodSchema = z.object({
  clientIds: z.array(z.string()),
  deckType: z.enum(DECK_TYPES).nullable(),
  slides: z.number().int().nullable(),
  photoChoices: z.array(z.string()),
  template: z.enum([...TEMPLATE_IDS, 'auto']).nullable(),
  reply: z.string(),
});

const SYSTEM = `You read requests that real-estate agents type into DriveFlow, an app that builds branded slide decks from the photos in their Google Drive. Pull out what the agent asked for. Fill a field only when the request says it or clearly implies it; otherwise use null, and the app will ask.

- clientIds: the ids of the clients the request is for, chosen from the client list. Usually one; several when the agent asks for decks for more than one client ("portfolios for Highrize and Elysium"): each gets its own deck. Match names loosely: first word, partial names, small typos, "@" mentions. Include the tagged clients as well as any the request names. Never make up an id. Empty if you can't tell.
- deckType: "Portfolio", "Proposal" or "Moodboard".
- slides: the number of slides, if one is given.
- photoChoices: which photos to use. Each entry is "Best of everything", "Exteriors", "Interiors" or "Night renders" when the request matches one of those, otherwise the agent's own short words (for example "pool and garden"). Several entries only when the agent wants separate decks for different sets of photos ("an interiors and an exteriors portfolio", "interiors and night portfolios"): each makes its own deck. One deck that mixes things ("a portfolio with the pool and the living room") is one entry. Empty if not said.
- template: "classic", "editorial", "split" or "bold" when the request names one; "auto" when the agent asks you to choose the template or the look.
- reply: one or two short, warm sentences to the agent in plain words, saying what you'll make (how many decks, when more than one). If you can't tell which client it's for, ask. Never mention ids or field names.`;

/** Asks Claude to read the request (structured JSON output). Falls back to the rules on any problem. */
export class ClaudeAssistant implements Assistant {
  constructor(
    private readonly client: Anthropic,
    private readonly fallback: Assistant,
    private readonly model = 'claude-opus-5-5',
    private readonly log?: { warn: (o: object, m: string) => void },
  ) {}

  async understand(input: UnderstandInput): Promise<Understanding> {
    try {
      const response = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: 1024,
        // Reading a short request is quick work: low effort keeps it fast and cheap.
        output_config: { effort: 'low', format: betaZodOutputFormat(UnderstoodSchema) },
        // If the model declines, the API retries on a fallback model inside the same call.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        messages: [
          {
            role: 'user',
            content: JSON.stringify({
              clients: input.clients.map((c) => ({ id: c.id, name: c.name, description: c.meta })),
              taggedClientIds: taggedOf(input),
              request: input.text,
            }),
          },
        ],
      });
      if (response.stop_reason === 'refusal' || !response.parsed_output) throw new Error(`No usable answer (stop_reason: ${response.stop_reason})`);
      const out = response.parsed_output;
      return clean({ ...out, template: out.template as Understanding['template'] }, input, 'ai');
    } catch (err) {
      this.log?.warn({ err: err instanceof Anthropic.APIError ? { status: err.status, message: err.message } : String(err) }, 'Assistant fell back to the rule-based reader');
      return this.fallback.understand(input);
    }
  }
}

/** Claude when a key is configured, else the rule-based reader. */
export function createAssistant(opts: { apiKey?: string; model?: string; log?: { warn: (o: object, m: string) => void } }): Assistant {
  const rules = new RulesAssistant();
  if (!opts.apiKey) return rules;
  const client = new Anthropic({ apiKey: opts.apiKey, timeout: 20_000, maxRetries: 1 });
  return new ClaudeAssistant(client, rules, opts.model, opts.log);
}
