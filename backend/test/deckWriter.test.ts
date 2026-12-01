import type Anthropic from '@anthropic-ai/sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PALETTES, SLIDE_LAYOUTS, TEMPLATES, TYPEFACES } from '../src/domain/catalog.js';
import { ClaudeDeckWriter, finishDeck, type RawDeck, type RawSlide, type WriteInput } from '../src/services/deckWriter.js';
import { call, FakeDeckWriter, makeApp, newUser, type TestApp, withDrive } from './helpers.js';

const photo = (id: string, subject: string, night = false) => ({ id, name: `${id}.jpg`, scene: 'exterior', night, subject, caption: `A ${subject}`, tags: [subject] });
const INPUT: WriteInput = {
  client: { name: 'Highrize Villas', meta: 'Luxury villas' },
  deckType: 'Proposal',
  slides: 7,
  request: 'a warm proposal, lead with the pool',
  template: null,
  notes: [{ file: 'README.txt', text: '48 villas on 9 acres.' }],
  photos: [photo('p1', 'front facade'), photo('p2', 'swimming pool'), photo('p3', 'garden', true)],
};
const s = (over: Partial<RawSlide> & { photoId: string }): RawSlide => ({ layout: 'photo', photo2Id: null, title: 'A slide', caption: null, body: null, facts: [], ...over });
const raw = (over: Partial<RawDeck> = {}): RawDeck => ({
  template: 'bold',
  palette: 'ivory',
  typeface: 'luxe',
  title: '“Highrize by the pool”',
  subtitle: '48 villas on 9 acres',
  slides: [
    s({ layout: 'cover', photoId: 'p2', title: 'ignored', caption: 'ignored too' }),
    s({ layout: 'text', photoId: 'p1', title: 'About the project', body: 'Forty-eight villas.', facts: [{ label: 'Homes', value: '48 villas' }] }),
    s({ photoId: 'p1', title: 'Arrival', caption: 'Arrival' }),
    s({ layout: 'pair', photoId: 'p3', photo2Id: 'p2', title: '  Lit   garden ', caption: 'Warm lights after dark.' }),
    s({ layout: 'closing', photoId: 'p2', title: 'Let’s talk', caption: 'Book a visit this week.' }),
  ],
  note: 'I used Bold in Ivory & Bronze for a warm feel.',
  ...over,
});

describe('finishDeck (checks what Claude designed)', () => {
  it('keeps the design, puts the name and subtitle on the cover and keeps the closing last', () => {
    const d = finishDeck(raw(), INPUT)!;
    expect(d).toMatchObject({ template: 'bold', design: { palette: 'ivory', type: 'luxe' }, title: 'Highrize by the pool', note: 'I used Bold in Ivory & Bronze for a warm feel.' });
    expect(d.slides).toHaveLength(7);
    expect(d.slides[0]).toEqual({ photoId: 'p2', title: 'Highrize by the pool', layout: 'cover', caption: '48 villas on 9 acres' });
    expect(d.slides[1]).toEqual({ photoId: 'p1', title: 'About the project', layout: 'text', body: 'Forty-eight villas.', facts: [{ label: 'Homes', value: '48 villas' }] });
    // A caption that only repeats the title is dropped; spaces are tidied.
    expect(d.slides[2]).toEqual({ photoId: 'p1', title: 'Arrival', layout: 'photo' });
    expect(d.slides[3]).toEqual({ photoId: 'p3', title: 'Lit garden', caption: 'Warm lights after dark.', layout: 'pair', photo2Id: 'p2' });
    // Too few slides: written photo slides repeat (never the cover or a text page), before the closing.
    expect(d.slides.slice(4, 6).map((x) => x.layout)).toEqual(['photo', 'pair']);
    // The last page is always the Thank you page; Claude's line stays as its caption.
    expect(d.slides[6]).toEqual({ photoId: 'p2', layout: 'closing', title: 'Thank you', caption: 'Book a visit this week.' });
  });

  it('always ends on a Thank you page, adding one when Claude leaves it out', () => {
    const noClosing = finishDeck(raw({ slides: raw().slides.slice(0, 4) }), INPUT)!;
    expect(noClosing.slides).toHaveLength(7);
    expect(noClosing.slides.at(-1)).toEqual({ photoId: 'p2', layout: 'closing', title: 'Thank you' });
    // A sign-off written as the title becomes the caption.
    const signOff = finishDeck(raw({ slides: [...raw().slides.slice(0, 4), s({ layout: 'closing', photoId: 'p1', title: 'Let’s find your home' })] }), INPUT)!;
    expect(signOff.slides.at(-1)).toEqual({ photoId: 'p1', layout: 'closing', title: 'Thank you', caption: 'Let’s find your home' });
  });

  it('always uses the template the agent asked for', () => {
    expect(finishDeck(raw({ template: 'bold' }), { ...INPUT, template: 'split' })!.template).toBe('split');
  });

  it('drops photos that aren’t in the deck and cuts extra slides', () => {
    const many = raw({ slides: [s({ photoId: 'made-up' }), ...raw().slides.slice(0, 4), ...raw().slides.slice(1, 4), raw().slides[4]!] });
    const d = finishDeck(many, INPUT)!;
    expect(d.slides).toHaveLength(7);
    expect(d.slides.every((x) => ['p1', 'p2', 'p3'].includes(x.photoId))).toBe(true);
    expect(d.slides.at(-1)!.layout).toBe('closing');
    expect(finishDeck(raw({ slides: [s({ photoId: 'made-up' })] }), INPUT)).toBeNull();
    expect(finishDeck(raw({ template: 'neon' }), INPUT)).toBeNull();
  });

  it('turns slides it can’t draw into photo slides', () => {
    const d = finishDeck(
      raw({
        palette: 'neon',
        typeface: 'comic',
        slides: [
          s({ photoId: 'p1' }),
          s({ layout: 'pair', photoId: 'p2', photo2Id: 'p2' }), // the same photo twice
          s({ layout: 'pair', photoId: 'p2', photo2Id: 'nope' }),
          s({ layout: 'feature', photoId: 'p3', body: '  ' }), // no paragraph
          s({ layout: 'closing', photoId: 'p1' }), // not last
          s({ layout: 'cover', photoId: 'p3' }), // not first
          s({ layout: 'wavy', photoId: 'p2' }),
        ],
      }),
      INPUT,
    )!;
    expect(d.design).toEqual({ palette: 'brand', type: 'modern' });
    expect(d.slides.map((x) => x.layout)).toEqual(['cover', 'photo', 'photo', 'photo', 'photo', 'photo', 'closing']);
    expect(d.slides.some((x) => x.photo2Id || x.body)).toBe(false);
  });

  it('cuts long text to the app’s limits and keeps facts on text pages only', () => {
    const long = 'x'.repeat(400);
    const facts = Array.from({ length: 6 }, (_, i) => ({ label: `${long}${i}`, value: long }));
    const d = finishDeck(
      raw({ title: long, subtitle: long, slides: [s({ photoId: 'p1' }), s({ layout: 'text', photoId: 'p2', title: long, caption: long, body: long, facts }), s({ layout: 'feature', photoId: 'p3', body: 'A big view.', facts })] }),
      { ...INPUT, slides: 4 },
    )!;
    expect(d.title).toHaveLength(60);
    expect(d.slides[0]!.caption).toHaveLength(140);
    expect(d.slides[1]!.title).toHaveLength(80);
    expect(d.slides[1]!.body).toHaveLength(320);
    expect(d.slides[1]!.facts).toHaveLength(4);
    expect(d.slides[1]!.facts!.every((f) => f.label.length === 24 && f.value.length === 20)).toBe(true);
    expect(d.slides[2]).toEqual({ photoId: 'p3', title: 'A slide', layout: 'feature', body: 'A big view.' });
  });
});

/** A stand-in for the Anthropic client that returns (or throws) what a test needs. */
function fakeClaude(result: unknown) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        parse: async (params: Record<string, unknown>) => {
          calls.push(params);
          if (result instanceof Error) throw result;
          return result;
        },
      },
    },
  } as unknown as Anthropic;
  return { client, calls };
}

describe('Claude deck writer', () => {
  it('sends the photos, notes, request and the design choices in one structured-output request', async () => {
    const { client, calls } = fakeClaude({ stop_reason: 'end_turn', parsed_output: raw() });
    const d = await new ClaudeDeckWriter(client).write(INPUT);
    expect(d?.slides).toHaveLength(7);
    expect(calls[0]).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', betas: ['server-side-fallback-2026-07-01'] });
    expect((calls[0]!.output_config as { effort: string }).effort).toBe('medium');
    const sent = JSON.parse((calls[0]!.messages as { content: string }[])[0]!.content);
    expect(sent).toMatchObject({ deckType: 'Proposal', slides: 7, request: 'a warm proposal, lead with the pool', requestedTemplate: null });
    expect(sent.projectNotes).toEqual([{ file: 'README.txt', text: '48 villas on 9 acres.' }]);
    expect(sent.templates.map((t: { id: string }) => t.id)).toEqual(TEMPLATES.map((t) => t.id));
    expect(sent.templates[0].bestFor).toBe(TEMPLATES[0].bestFor);
    expect(sent.palettes.map((p: { id: string }) => p.id)).toEqual(PALETTES.map((p) => p.id));
    expect(sent.typefaces.map((p: { id: string }) => p.id)).toEqual(TYPEFACES.map((p) => p.id));
    expect(sent.layouts.map((p: { id: string }) => p.id)).toEqual(SLIDE_LAYOUTS.map((p) => p.id));
    expect(sent.photos[1]).toEqual({ id: 'p2', file: 'p2.jpg', scene: 'exterior', night: false, subject: 'swimming pool', caption: 'A swimming pool', tags: ['swimming pool'] });
  });

  it('returns null when the call fails or the model declines', async () => {
    expect(await new ClaudeDeckWriter(fakeClaude(new Error('network down')).client).write(INPUT)).toBeNull();
    expect(await new ClaudeDeckWriter(fakeClaude({ stop_reason: 'refusal', parsed_output: null }).client).write(INPUT)).toBeNull();
  });
});

describe('decks designed by Claude', () => {
  let t: TestApp;
  let token: string;
  let clients: Awaited<ReturnType<typeof withDrive>>;
  const writer = new FakeDeckWriter();
  beforeAll(async () => {
    t = await makeApp({}, { deckWriter: writer });
    token = (await newUser(t, { company: 'TechGy Link' })).token;
    clients = await withDrive(t, token);
  });
  afterAll(async () => t.close());
  const create = (body: Record<string, unknown>) => call(t.app, 'POST', '/decks', { token, body });

  it('lists the templates, palettes, typefaces and layouts for the app and for Claude', async () => {
    const res = await call(t.app, 'GET', '/templates');
    expect(res.status).toBe(200);
    expect(res.body.ai).toBe(true);
    expect(res.body.templates.map((x: { id: string }) => x.id)).toEqual(['classic', 'editorial', 'split', 'bold']);
    expect(res.body.templates.every((x: { name: string; blurb: string; bestFor: string }) => x.name && x.blurb && x.bestFor)).toBe(true);
    expect(res.body.palettes.map((x: { id: string }) => x.id)).toContain('midnight');
    expect(res.body.typefaces.map((x: { id: string }) => x.id)).toEqual(['modern', 'classic', 'luxe']);
    expect(res.body.layouts.map((x: { id: string }) => x.id)).toEqual(['cover', 'photo', 'feature', 'pair', 'text', 'closing']);
  });

  it('lets Claude design the deck from the photos and the client’s notes files', async () => {
    const res = await create({ clientId: clients.byName('Highrize Villas').id, type: 'Proposal', slides: 8, template: 'auto', request: 'a proposal with the night shots' });
    expect(res.status).toBe(201);
    // Highrize has a night render, so the stand-in picks Bold in Midnight & Gold.
    expect(res.body).toMatchObject({ writer: 'ai', template: 'bold', design: { palette: 'midnight', type: 'luxe' }, title: 'Highrize Villas by night', slides: 8 });
    const list = res.body.slideList;
    expect(list[0]).toMatchObject({ layout: 'cover', title: 'Highrize Villas by night', caption: 'Luxury villas' });
    expect(list[1]).toMatchObject({ layout: 'text', title: 'About the project', body: 'Facts from README.txt.', facts: [{ label: 'Notes files', value: '1' }] });
    expect(list[2].layout).toBe('pair');
    expect(list[2].photo2).toMatchObject({ missing: false });
    expect(list[2].photo2.url).toMatch(/^\/photos\//);
    expect(list[7]).toMatchObject({ layout: 'closing', title: 'Thank you' });
    const input = writer.inputs.at(-1)!;
    expect(input).toMatchObject({ deckType: 'Proposal', slides: 8, request: 'a proposal with the night shots', template: null });
    expect(input.notes.map((n) => n.file)).toEqual(['README.txt']);
    expect(input.notes[0]!.text).toContain('48 independent villas');
    expect(input.photos.some((p) => p.night)).toBe(true);
    expect(input.photos.find((p) => p.name === 'highrize-kitchen.jpg')?.scene).toBe('interior');
  });

  it('writes from the photos alone when the client has no notes', async () => {
    const res = await create({ clientId: clients.byName('Vijetha Vaibhogam').id, type: 'Moodboard', template: 'auto' });
    expect(writer.inputs.at(-1)!.notes).toEqual([]);
    expect(res.body.slideList.map((x: { layout: string }) => x.layout)).not.toContain('text');
    // Even a moodboard ends on the Thank you page.
    expect(res.body.slideList.at(-1)).toMatchObject({ layout: 'closing', title: 'Thank you' });
  });

  it('keeps the template the agent chose, and a title sent by the app', async () => {
    const res = await create({ clientId: clients.byName('Highrize Villas').id, type: 'Portfolio', template: 'classic', title: 'My own name' });
    expect(res.body).toMatchObject({ writer: 'ai', template: 'classic', title: 'My own name' });
    expect(writer.inputs.at(-1)!.template).toBe('classic');
  });

  it('keeps layouts, pairs, paragraphs and facts through Edit deck and on the share link', async () => {
    const d = (await create({ clientId: clients.byName('Reliance Elysium').id, type: 'Proposal', template: 'auto' })).body;
    type View = { photoId: string; title: string; caption: string | null; layout: string | null; photo2: { photoId: string } | null; body: string | null; facts: { label: string; value: string }[] };
    const keep = (x: View) => ({ photoId: x.photoId, title: x.title, caption: x.caption, layout: x.layout, photo2Id: x.photo2?.photoId ?? null, body: x.body, facts: x.facts });
    const [cover, text, pair] = d.slideList as View[];
    const edited = [keep(cover!), keep(pair!), { ...keep(text!), body: 'Edited paragraph', facts: [{ label: 'Towers', value: '2' }] }];
    const saved = await call(t.app, 'PUT', `/decks/${d.id}/slides`, { token, body: { slides: edited } });
    expect(saved.status).toBe(200);
    expect(saved.body.slideList.map((x: View) => x.layout)).toEqual(['cover', 'pair', 'text']);
    expect(saved.body.slideList[1].photo2.photoId).toBe(pair!.photo2!.photoId);
    expect(saved.body.slideList[2]).toMatchObject({ body: 'Edited paragraph', facts: [{ label: 'Towers', value: '2' }] });

    const shared = (await call(t.app, 'GET', `/public/decks/${d.share.id}`)).body;
    expect(shared.design).toEqual(d.design);
    expect(shared.slides[1].layout).toBe('pair');
    expect(shared.slides[2]).toMatchObject({ layout: 'text', body: 'Edited paragraph' });
    // The pair's second photo can be fetched through the share link.
    const second = await call(t.app, 'GET', shared.slides[1].photo2.url);
    expect(second.status).toBe(200);
  });

  it('refuses a second photo from another client in Edit deck', async () => {
    const d = (await create({ clientId: clients.byName('Reliance Elysium').id, type: 'Proposal', template: 'auto' })).body;
    const other = (await call(t.app, 'GET', `/clients/${clients.byName('Highrize Villas').id}`, { token })).body.photos[0].id;
    const res = await call(t.app, 'PUT', `/decks/${d.id}/slides`, { token, body: { slides: [{ photoId: d.slideList[0].photoId, title: 'x', layout: 'pair', photo2Id: other }] } });
    expect(res.status).toBe(400);
  });

  it('builds the deck by the rules when Claude can’t write it', async () => {
    writer.fail = true;
    try {
      const res = await create({ clientId: clients.byName('Highrize Villas').id, type: 'Portfolio', slides: 6, template: 'auto' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ writer: 'rules', template: 'classic', design: null, note: null, slides: 6 });
      expect(res.body.slideList[1]).toMatchObject({ caption: null, layout: null, photo2: null, body: null, facts: [] });
    } finally {
      writer.fail = false;
    }
  });
});

describe('without Claude', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await makeApp();
  });
  afterAll(async () => t.close());

  it('says templates are chosen by hand and builds decks by the rules', async () => {
    expect((await call(t.app, 'GET', '/templates')).body.ai).toBe(false);
    const { token } = await newUser(t);
    const { byName } = await withDrive(t, token);
    const res = await call(t.app, 'POST', '/decks', { token, body: { clientId: byName('Vijetha Vaibhogam').id, type: 'Proposal', template: 'auto', request: 'anything' } });
    expect(res.body).toMatchObject({ writer: 'rules', template: 'classic', title: 'Villa township proposal', design: null });
  });
});
