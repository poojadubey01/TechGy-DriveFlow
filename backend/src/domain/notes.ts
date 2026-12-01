import type { ClientNote } from '../db/schema.js';

/** Tidies text read from a notes file: no BOM, Unix line ends, no runs of blank lines or trailing spaces. */
const BOM = String.fromCharCode(0xfeff);

export function cleanNoteText(text: string) {
  return (text.startsWith(BOM) ? text.slice(1) : text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The notes as Claude gets them: file name and text, at most `max` characters in all. */
export function notesForClaude(notes: readonly ClientNote[], max: number): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = [];
  let left = max;
  for (const n of notes) {
    if (left <= 0) break;
    const text = n.text.slice(0, left);
    out.push({ file: n.name, text });
    left -= text.length;
  }
  return out;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What the notes say about one photo: the lines that name its file ("highrize-suite.jpg: master
 * suite on the first floor"). Matches the full name, or the name without its extension when that is
 * distinctive enough. Empty when no line mentions it.
 */
export function notesAboutPhoto(notes: readonly ClientNote[], fileName: string): string[] {
  const stem = fileName.replace(/\.[a-z0-9]{2,5}$/i, '');
  const words = [fileName, ...(stem.length >= 4 && stem !== fileName ? [stem] : [])];
  const pattern = new RegExp(`(^|[^\\w-])(${words.map(escape).join('|')})(?![\\w-])`, 'i');
  return notes.flatMap((n) =>
    n.text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && pattern.test(line))
      .map((line) => line.slice(0, 300)),
  );
}
