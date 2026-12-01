import { describe, expect, it } from 'vitest';

import { cleanNoteText, notesAboutPhoto, notesForClaude } from '../src/domain/notes.js';

const note = (name: string, text: string) => ({ fileId: name, name, modifiedTime: null, text });

describe('project notes', () => {
  it('finds the lines that talk about a photo, by file name with or without its extension', () => {
    const notes = [note('README.txt', 'Photos\n- IMG_2041.jpg: master bedroom\n- villa-a: the corner villa\nIMG_20410.jpg is a copy\n- pool.jpg: lap pool'), note('more.md', 'villa-a-night.jpg is the same villa at dusk')];
    expect(notesAboutPhoto(notes, 'IMG_2041.jpg')).toEqual(['- IMG_2041.jpg: master bedroom']);
    expect(notesAboutPhoto(notes, 'villa-a.png')).toEqual(['- villa-a: the corner villa']);
    // Short names only match in full (with the extension).
    expect(notesAboutPhoto(notes, 'pool.jpg')).toEqual(['- pool.jpg: lap pool']);
    expect(notesAboutPhoto(notes, 'gym.jpg')).toEqual([]);
  });

  it('tidies text and caps what Claude gets', () => {
    expect(cleanNoteText(`${String.fromCharCode(0xfeff)}a  \r\n\r\n\r\n\r\nb\t\n`)).toBe('a\n\nb');
    expect(notesForClaude([note('a', 'x'.repeat(8)), note('b', 'y'.repeat(8)), note('c', 'z')], 12)).toEqual([
      { file: 'a', text: 'x'.repeat(8) },
      { file: 'b', text: 'y'.repeat(4) },
    ]);
  });
});
