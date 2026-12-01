import { describe, expect, it } from 'vitest';

import { rulesAnalysis } from '../src/domain/photoLabels.js';
import { buildSlides, coverTitle, kindFromText, pickPhotos, uniqueTitle } from '../src/domain/slides.js';
import { deviceFromUserAgent } from '../src/lib/device.js';
import { isShareId, newShareId, Secrets } from '../src/lib/crypto.js';

const p = (id: string, kind: string | null) => ({ id, kind });

describe('deck builder rules (same as the app)', () => {
  it('reads photo kinds from words and file names', () => {
    expect(kindFromText('villas-night.jpg')?.kind).toBe('night');
    expect(kindFromText('Master_Bedroom_02.JPG')?.kind).toBe('interior');
    expect(kindFromText('pool and garden')?.kind).toBe('exterior');
    expect(kindFromText('IMG_2041.jpg')).toBeNull();
  });

  it('names decks from the client', () => {
    expect(coverTitle({ name: 'Highrize Villas', meta: 'Luxury villas' }, 'Portfolio')).toBe('Luxury villa portfolio');
    expect(coverTitle({ name: 'Highrize Villas', meta: '' }, 'Proposal')).toBe('Highrize Villas proposal');
    expect(uniqueTitle('Luxury villa portfolio', new Set(['Luxury villa portfolio', 'Luxury villa portfolio 2']))).toBe('Luxury villa portfolio 3');
  });

  it('cycles photos, titles slides by what they show and ends on the Thank you page', () => {
    const slides = buildSlides([p('a', 'exterior'), p('b', 'interior'), p('c', null)], 5, 'My deck');
    expect(slides.map((s) => s.photoId)).toEqual(['a', 'b', 'c', 'a', 'a']);
    expect(slides.map((s) => s.title)).toEqual(['My deck', 'Living spaces that open up', 'Arrival and first impressions', 'Set among green open spaces', 'Thank you']);
    expect(slides.map((s) => s.layout ?? null)).toEqual([null, null, null, null, 'closing']);
    expect(buildSlides([], 5, 'x')).toEqual([]);
  });

  it('never pads a kind with other photos', () => {
    const gallery = [p('1', 'exterior'), p('2', 'interior'), p('3', 'interior'), p('4', 'night'), p('5', 'exterior')];
    expect(pickPhotos(gallery, 'Best of everything').photos).toHaveLength(5);
    // Exteriors = every outside view, daytime first, then night. No interiors.
    expect(pickPhotos(gallery, 'Exteriors')).toEqual({ photos: [gallery[0], gallery[4], gallery[3]] });
    const night = pickPhotos(gallery, 'Night renders');
    expect(night.photos.map((x) => x.id)).toEqual(['4']);
    expect(night.note).toBe('I found only 1 night photo, so the slides will repeat it.');
    // None of that kind: everything comes back for the user to trim, and the note says why.
    const none = pickPhotos([p('1', 'interior'), p('2', 'interior')], 'Exteriors');
    expect(none.photos).toHaveLength(2);
    expect(none.note).toBe('I couldn’t find any exterior photos for this client, so here are all the photos. Remove any you don’t want.');
  });

  it('goes by what the photo analysis saw, not just the kind', () => {
    // A night shot of a bedroom and a floor plan are not exteriors.
    const gallery = [
      { id: 'a', kind: 'night', scene: 'interior', night: true, tags: ['bedroom'] },
      { id: 'b', kind: null, scene: 'other', night: false, tags: ['plan'] },
      { id: 'c', kind: 'exterior', scene: 'exterior', night: false, subject: 'swimming pool', tags: ['pool', 'water'] },
      { id: 'd', kind: 'exterior', scene: 'exterior', night: false, subject: 'front facade', tags: ['facade'] },
      { id: 'e', kind: 'interior', scene: 'interior', night: false, subject: 'kitchen', caption: 'Open kitchen with an island', tags: ['kitchen'] },
    ];
    const ids = (choice: string) => pickPhotos(gallery, choice).photos.map((x) => x.id);
    expect(ids('Exteriors')).toEqual(['c', 'd']);
    expect(ids('Interiors')).toEqual(['a', 'e']);
    expect(ids('Night renders')).toEqual(['a']);
    // Typed words narrow by what the photos show.
    expect(ids('the pool')).toEqual(['c']);
    expect(ids('kitchen island')).toEqual(['e']);
    expect(ids('facade')).toEqual(['d']);
  });

  it('labels photos from file names and descriptions without AI', () => {
    expect(rulesAnalysis('villas-night.jpg')).toMatchObject({ scene: 'exterior', night: true });
    expect(rulesAnalysis('highrize-living.jpg')).toMatchObject({ scene: 'interior', night: false, subject: 'living room' });
    expect(rulesAnalysis('vijetha-pool.jpg')).toMatchObject({ scene: 'exterior', subject: 'swimming pool', tags: ['pool', 'water', 'amenity', 'exterior'] });
    expect(rulesAnalysis('highrize.jpg', 'exterior')).toMatchObject({ scene: 'exterior', night: false });
    expect(rulesAnalysis('Site_Plan.png')).toMatchObject({ scene: 'other' });
    expect(rulesAnalysis('IMG_2041.jpg')).toBeNull();
  });
});

describe('small helpers', () => {
  it('makes unguessable share codes', () => {
    const codes = new Set(Array.from({ length: 500 }, newShareId));
    expect(codes.size).toBe(500);
    for (const c of codes) expect(isShareId(c)).toBe(true);
    expect(isShareId('k7q2m9xw4hpa')).toBe(true);
    expect(isShareId('K7Q2M9XW4HPA')).toBe(false);
  });

  it('encrypts and decrypts secrets, and detects tampering', () => {
    const s = new Secrets(Buffer.alloc(32, 3).toString('base64'));
    const sealed = s.encrypt('1//refresh-token');
    expect(sealed).not.toContain('refresh');
    expect(s.decrypt(sealed)).toBe('1//refresh-token');
    const tampered = sealed.slice(0, -2) + (sealed.endsWith('A') ? 'BB' : 'AA');
    expect(() => s.decrypt(tampered)).toThrow();
  });

  it('guesses the device from the browser', () => {
    expect(deviceFromUserAgent('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)')).toBe('tablet');
    expect(deviceFromUserAgent('Mozilla/5.0 (Linux; Android 16; Pixel 10) Mobile Safari')).toBe('phone');
    expect(deviceFromUserAgent('Mozilla/5.0 (Linux; Android 16; SM-X910)')).toBe('tablet');
    expect(deviceFromUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)')).toBe('laptop');
    expect(deviceFromUserAgent(undefined)).toBe('laptop');
  });
});
