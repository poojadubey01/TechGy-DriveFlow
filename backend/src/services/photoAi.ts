import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

import { type Analysis, PHOTO_SCENES } from '../domain/photoLabels.js';

/** A photo as the picker sees it: its id and labels. */
export type PickablePhoto = { id: string; scene: string | null; night: boolean | null; subject: string | null; caption: string | null; tags: readonly string[] };

export type PickResult = { photoIds: string[]; note: string | null };

/**
 * Claude for photos: labels what a photo shows by looking at it, and reads a typed request
 * ("pool and garden") against those labels. Without a key, `enabled` is false and callers keep the
 * file-name labels and the rule-based picking.
 */
export interface PhotoAi {
  readonly enabled: boolean;
  /**
   * Labels one photo from the image itself (an 800 px JPEG). `context`: the project it belongs to and
   * what the agent's notes files say about this file. Throws when it can't.
   */
  analyze(input: { image: Buffer; name: string; context?: string }): Promise<Analysis>;
  /** The ids of the photos that match a typed request, best first (`notes`: the client's notes files). Null when it can't answer. */
  pick(input: { request: string; photos: readonly PickablePhoto[]; notes?: readonly { file: string; text: string }[] }): Promise<PickResult | null>;
}

/** No AI: photos keep the labels from their file names, and typed requests use the rules. */
export class NoPhotoAi implements PhotoAi {
  readonly enabled = false;
  async analyze(): Promise<Analysis> {
    throw new Error('Photo analysis needs ANTHROPIC_API_KEY');
  }
  async pick() {
    return null;
  }
}

const AnalysisSchema = z.object({
  scene: z.enum(PHOTO_SCENES),
  night: z.boolean(),
  subject: z.string(),
  caption: z.string(),
  tags: z.array(z.string()),
});

const ANALYZE_SYSTEM = `You label photos for DriveFlow, an app that builds real-estate slide decks from the photos in an agent's Google Drive. Look at the image and say what it shows. The file name is only a hint; trust the image. You may also get the project's name and the agent's notes about this file: use them for names and details the image can't show (which villa type, which floor), but never let them override what the image clearly shows.

- scene: "exterior" for anything shot outside or showing the outside of the property: facades, the building or towers, entrances, pools, gardens, lawns, streets, aerial views, balconies and terraces seen from outside. "interior" for anything inside: living rooms, kitchens, dining areas, bedrooms, bathrooms, lobbies, gyms, clubhouse rooms, corridors. "other" for anything that isn't a photo or render of the property: floor plans, site plans, maps, brochure pages, logos, text.
- night: true for night or dusk shots (dark sky, lights on), otherwise false.
- subject: two or three lowercase words for the main subject, e.g. "front facade", "swimming pool", "living room", "aerial view".
- caption: one short, plain sentence (at most 12 words) describing the photo, as an agent would.
- tags: three to eight lowercase words or short phrases someone might type to find this photo: the space, notable features, views, materials, and any name from the notes.`;

const PickSchema = z.object({ photoIds: z.array(z.string()), note: z.string().nullable() });

const PICK_SYSTEM = `You choose photos for a real-estate slide deck in DriveFlow. You get the agent's request, the client's photos with labels (scene: exterior / interior / other, night, subject, caption, tags) and sometimes the agent's notes files (which may describe photos by file name). Return the ids of the photos that match the request, best match first.

- Include only photos that really match. Never add other photos to make up numbers: if the agent asks for exteriors, return no interiors.
- If nothing matches, return an empty list.
- note: one short, friendly sentence to the agent when you return fewer than 3 photos (say the slides will repeat them) or none (say what you couldn't find); otherwise null. Never mention ids or labels.`;

type Log = { warn: (o: object, m: string) => void };
const describe = (err: unknown) => (err instanceof Anthropic.APIError ? { status: err.status, message: err.message } : String(err));

/** Claude, with structured JSON output, at low effort (labelling a photo is quick work). */
export class ClaudePhotoAi implements PhotoAi {
  readonly enabled = true;

  constructor(
    private readonly client: Anthropic,
    private readonly model = 'claude-opus-5-5',
    private readonly log?: Log,
  ) {}

  async analyze(input: { image: Buffer; name: string; context?: string }): Promise<Analysis> {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 1024,
      output_config: { effort: 'low', format: betaZodOutputFormat(AnalysisSchema) },
      // If the model declines, the API retries on a fallback model inside the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: ANALYZE_SYSTEM,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: input.image.toString('base64') } },
            { type: 'text', text: [`File name: ${input.name}`, ...(input.context ? [input.context] : [])].join('\n') },
          ],
        },
      ],
    });
    if (response.stop_reason === 'refusal' || !response.parsed_output) throw new Error(`No usable labels (stop_reason: ${response.stop_reason})`);
    const out = response.parsed_output;
    const tags = [...new Set(out.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 8);
    return {
      scene: out.scene,
      night: out.night,
      subject: out.subject.trim().toLowerCase().slice(0, 40) || null,
      caption: out.caption.trim().slice(0, 120) || null,
      tags,
    };
  }

  async pick(input: { request: string; photos: readonly PickablePhoto[]; notes?: readonly { file: string; text: string }[] }): Promise<PickResult | null> {
    try {
      const response = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: 1024,
        output_config: { effort: 'low', format: betaZodOutputFormat(PickSchema) },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: PICK_SYSTEM,
        messages: [{ role: 'user', content: JSON.stringify({ request: input.request, photos: input.photos, ...(input.notes?.length ? { notes: input.notes } : {}) }) }],
      });
      if (response.stop_reason === 'refusal' || !response.parsed_output) throw new Error(`No usable answer (stop_reason: ${response.stop_reason})`);
      const known = new Set(input.photos.map((p) => p.id));
      // Only this client's photos, each once.
      const photoIds = [...new Set(response.parsed_output.photoIds.filter((id) => known.has(id)))];
      return { photoIds, note: response.parsed_output.note?.trim().slice(0, 300) || null };
    } catch (err) {
      this.log?.warn({ err: describe(err) }, 'Photo picking fell back to the rules');
      return null;
    }
  }
}

/** Claude when a key is configured, else no photo AI. */
export function createPhotoAi(opts: { apiKey?: string; model?: string; log?: Log }): PhotoAi {
  if (!opts.apiKey) return new NoPhotoAi();
  const client = new Anthropic({ apiKey: opts.apiKey, timeout: 30_000, maxRetries: 1 });
  return new ClaudePhotoAi(client, opts.model, opts.log);
}
