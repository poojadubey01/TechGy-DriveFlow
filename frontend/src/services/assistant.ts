/** The chat assistant (POST /assistant/understand): reads a typed request into deck settings. */
import { api } from '@/api/client';

export type Understanding = {
  /** 'ai' = read by Claude; 'rules' = the server's built-in reader (no AI key set). */
  source: 'ai' | 'rules';
  clientId: string | null;
  /** Every client the request is for (one deck each). Older APIs leave it out. */
  clientIds?: string[];
  deckType: 'Portfolio' | 'Proposal' | 'Moodboard' | null;
  slides: number | null;
  /** "Best of everything" / "Exteriors" / "Interiors" / "Night renders", or the person's own words. */
  photoChoice: string | null;
  /** Each photo set makes its own deck ("Interiors" and "Exteriors" = two decks). Older APIs leave it out. */
  photoChoices?: string[];
  /** A template id, or 'auto' when the person asked DriveFlow to choose. */
  template: 'classic' | 'editorial' | 'split' | 'bold' | 'auto' | null;
  reply: string;
};

/** `clientIds`: every client tagged with @. */
export function understand(text: string, clientIds: readonly string[] = []) {
  return api<Understanding>('/assistant/understand', { method: 'POST', body: { text, clientId: clientIds[0] ?? null, clientIds }, timeoutMs: 25_000 });
}
