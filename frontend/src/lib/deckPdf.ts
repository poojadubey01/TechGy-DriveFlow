import { PlusJakartaSans_400Regular } from '@expo-google-fonts/plus-jakarta-sans/400Regular';
import { PlusJakartaSans_600SemiBold } from '@expo-google-fonts/plus-jakarta-sans/600SemiBold';
import { Asset as ExpoAsset } from 'expo-asset';
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { SaveToDownloadsModule } from '../../modules/save-to-downloads';

import type { ToastMessage } from '@/components/ui/Toast';
import type { Asset, DeckSlide } from '@/data/clients';
import { contactItems, DECK_FONTS, type DeckDesign, type DeckSender, layoutOf, resolveDesign, shade, type SlideFact, type SlideLayout, surfaceOf, type TypefaceId, withAlpha } from '@/data/deckDesign';
import type { TemplateId } from '@/data/templates';

/** Escapes text placed into the PDF's HTML. */
function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** A slide photo → data URI, so the PDF is self-contained (the photo URLs are signed and expire). */
async function toDataUri(photo: Asset): Promise<string> {
  // The web print frame loads the (signed) URL itself; it needs a full URL.
  if (Platform.OS === 'web') return new URL(photo.uri, window.location.href).href;
  if (photo.uri.startsWith('file:')) return `data:image/jpeg;base64,${await new File(photo.uri).base64()}`;
  // One cache file per photo id (letters, digits and dashes only); a later download replaces it.
  const target = new File(Paths.cache, `pdf-photo-${photo.id.replace(/[^A-Za-z0-9-]/g, '')}.jpg`);
  const file = await File.downloadFileAsync(photo.uri, target, { idempotent: true });
  return `data:image/jpeg;base64,${await file.base64()}`;
}

/** A bundled font file as a CSS url(): a data URI on phones (the print engine can't read app assets), the asset URL on the web. */
async function fontUrl(mod: number): Promise<string> {
  const asset = ExpoAsset.fromModule(mod);
  if (Platform.OS === 'web') return asset.uri;
  await asset.downloadAsync();
  const uri = asset.localUri ?? asset.uri;
  return `data:font/ttf;base64,${await new File(uri).base64()}`;
}

const DISPLAY_FILE: Record<TypefaceId, number> = {
  modern: PlusJakartaSans_600SemiBold,
  classic: DECK_FONTS.PlayfairDisplay_500Medium,
  luxe: DECK_FONTS.CormorantGaramond_600SemiBold,
};

/** The app's sans (body) and the deck's title face, embedded so the PDF looks like the app. Empty if they can't be read. */
async function fontCss(type: TypefaceId): Promise<string> {
  try {
    const [regular, semibold, display] = await Promise.all([fontUrl(PlusJakartaSans_400Regular), fontUrl(PlusJakartaSans_600SemiBold), fontUrl(DISPLAY_FILE[type])]);
    return [
      `@font-face { font-family: DFSans; font-weight: 400; src: url("${regular}"); }`,
      `@font-face { font-family: DFSans; font-weight: 600; src: url("${semibold}"); }`,
      `@font-face { font-family: DFDisplay; font-weight: 400; src: url("${display}"); }`,
    ].join('\n');
  } catch (e) {
    if (__DEV__) console.warn('[DriveFlow] PDF fonts not embedded:', e);
    return '';
  }
}

/** Web: print the deck's own HTML in a hidden frame (expo-print on web only prints the current page). */
async function printOnWeb(doc: string, photos: string[]) {
  await Promise.all(
    photos.map(
      (src) =>
        new Promise((done) => {
          const im = new window.Image();
          im.onload = done;
          im.onerror = done;
          im.src = src;
        }),
    ),
  );
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(frame);
  const d = frame.contentDocument;
  const w = frame.contentWindow;
  if (!d || !w) {
    frame.remove();
    throw new Error('Printing is not available in this browser');
  }
  d.open();
  d.write(doc);
  d.close();
  // Wait for every photo (and font) to load before opening the print dialog.
  await Promise.all(
    Array.from(d.images).map((img) =>
      img.complete
        ? null
        : new Promise((done) => {
            img.addEventListener('load', done);
            img.addEventListener('error', done);
          }),
    ),
  );
  await d.fonts?.ready;
  w.focus();
  w.print();
  setTimeout(() => frame.remove(), 1000);
}

/** Brand shown on the cover page; `null` = unbranded. */
export type PdfBrand = { name: string; accent: string } | null;

type Page = { src: string; src2?: string; title: string; caption?: string; layout: SlideLayout; body?: string; facts?: SlideFact[] };

type HtmlOptions = {
  brand: PdfBrand;
  template: TemplateId;
  design: DeckDesign | null;
  /** The deck type, on the cover. */
  kicker: string;
  sender: DeckSender | null;
  fonts: string;
};

/** 1 x 1 transparent pixel: the <img> keeps its layout; the real photo comes from its CSS class. */
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';

/** The page grid: 320 x 180 units (as in components/SlideView.tsx), drawn at 3 px per unit = 960 x 540 px. */
const U = 3;
const H = 180;
const px = (n: number) => `${Math.round(n * U * 100) / 100}px`;

/**
 * One 960 x 540 page per slide, in the deck's template, palette and title face. The same layouts and
 * numbers as components/SlideView.tsx, so the PDF matches what the app shows.
 */
function html(client: { name: string }, deck: string, pages: Page[], o: HtmlOptions) {
  // Each distinct photo is written once (as a CSS class) and reused by every slide that shows it,
  // so a 40-slide deck carries ~7 photos instead of 40 copies.
  const photoIndex = new Map<string, number>();
  for (const pg of pages) for (const src of [pg.src, pg.src2]) if (src && !photoIndex.has(src)) photoIndex.set(src, photoIndex.size);
  const photoCss = [...photoIndex].map(([src, i]) => `.ph${i} { content: url("${src.replace(/"/g, '%22')}"); }`).join('\n');

  const { palette: p, face } = resolveDesign(o.design, o.brand?.accent);
  const s = surfaceOf(o.template, p);
  const eyebrow = esc(client.name);
  const brandName = o.brand ? esc(o.brand.name) : null;
  const topLine = brandName ?? eyebrow;
  const kickerLine = [brandName ? eyebrow : null, o.kicker ? esc(o.kicker) : null].filter(Boolean).join(' · ');
  const serif = face.font !== TYPE_SANS;

  const clamp = (n: number) => (n === 1 ? 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' : `display:-webkit-box;-webkit-line-clamp:${n};-webkit-box-orient:vertical;overflow:hidden;`);
  const display = (size: number, color: string) => {
    const z = size * face.scale;
    return `font-family:DFDisplay,${serif ? 'Georgia,serif' : 'sans-serif'};font-weight:400;font-size:${px(z)};line-height:${px(z * 1.14)};letter-spacing:${px(z * face.tracking)};color:${color};`;
  };
  const label = (size: number, color: string) => `font-family:DFSans,sans-serif;font-weight:600;font-size:${px(size)};letter-spacing:${px(size * 0.16)};text-transform:uppercase;color:${color};min-width:0;${clamp(1)}`;
  const txt = (size: number, color: string, lh = 1.42) => `font-family:DFSans,sans-serif;font-weight:400;font-size:${px(size)};line-height:${px(size * lh)};color:${color};`;
  const semi = (size: number, color: string) => `font-family:DFSans,sans-serif;font-weight:600;font-size:${px(size)};color:${color};min-width:0;${clamp(1)}`;
  const img = (src: string) => `<img class="ph${photoIndex.get(src)}" src="${PIXEL}" alt="" />`;
  const box = (src: string, style: string) => `<div style="position:absolute;overflow:hidden;${style}">${img(src)}</div>`;
  const div = (style: string, content: string) => `<div style="${style}">${content}</div>`;
  const opt = (value: string | undefined, style: string) => (value ? div(style, esc(value)) : '');
  const page = (bg: string, content: string) => `<section class="page" style="background:${bg}">${content}</section>`;

  const tag = o.brand
    ? `<div class="brand" style="left:${px(12)};top:${px(12)};height:${px(22)};padding:0 ${px(9)};border-radius:${px(11)};gap:${px(5)};font-size:${px(10.5)};color:${p.accent}"><i style="width:${px(6)};height:${px(6)};border-radius:${px(3)};background:${p.accent}"></i><span>${brandName}</span></div>`
    : '';
  const pill = (i: number) =>
    `<div style="position:absolute;right:${px(12)};top:${px(12)};height:${px(20)};line-height:${px(20)};padding:0 ${px(8)};border-radius:${px(10)};background:rgba(255,255,255,.22);${semi(9.5, '#fff')}">${i + 1} / ${pages.length}</div>`;
  const num = (i: number) => String(i + 1).padStart(2, '0');

  const cover = (pg: Page) => {
    const title = esc(pg.title);
    switch (o.template) {
      case 'editorial': {
        const bandTop = H * 0.53;
        return page(
          p.bg,
          div(`position:absolute;left:${px(14)};right:${px(14)};top:${px(11)};display:flex;justify-content:space-between;align-items:center;gap:${px(8)}`, div(semi(7.5, p.ink), topLine) + div(label(5.5, p.muted), kickerLine)) +
            div(`position:absolute;left:${px(14)};right:${px(14)};top:${px(24)};height:${px(0.7)};background:${p.line}`, '') +
            div(
              `position:absolute;left:${px(22)};right:${px(22)};top:${px(25)};height:${px(bandTop - 29)};display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center`,
              div(`${display(19, p.ink)}${clamp(2)}`, title) + opt(pg.caption, `${txt(7.5, p.muted)}margin-top:${px(3)};max-width:100%;${clamp(1)}`),
            ) +
            box(pg.src, `left:${px(14)};right:${px(14)};top:${px(bandTop)};bottom:${px(14)};border-radius:${px(7)}`),
        );
      }
      case 'split':
        return page(
          p.bg,
          box(pg.src, 'right:0;top:0;bottom:0;width:58%') +
            div(
              `position:absolute;left:0;top:0;bottom:0;width:42%;padding:${px(14)};display:flex;flex-direction:column;justify-content:space-between`,
              div(semi(8, p.accent), topLine) +
                div(
                  '',
                  div(`width:${px(16)};height:${px(2.5)};border-radius:${px(2)};background:${p.accent}`, '') +
                    (kickerLine ? div(`${label(5.5, p.muted)}margin-top:${px(7)}`, kickerLine) : '') +
                    div(`${display(17, p.ink)}margin-top:${px(3)};${clamp(3)}`, title) +
                    opt(pg.caption, `${txt(7.5, p.muted)}margin-top:${px(4)};${clamp(2)}`),
                ),
            ),
        );
      case 'bold': {
        const on = p.onAccent;
        return page(
          p.accent,
          box(pg.src, `right:${px(12)};top:${px(12)};bottom:${px(12)};width:46%;border-radius:${px(7)}`) +
            div(
              `position:absolute;left:${px(16)};top:${px(14)};bottom:${px(14)};width:42%;display:flex;flex-direction:column;justify-content:space-between`,
              div(semi(8, withAlpha(on, 0.92)), topLine) +
                div(
                  '',
                  (kickerLine ? div(label(5.5, withAlpha(on, 0.78)), kickerLine) : '') +
                    div(`${display(20, on)}margin-top:${px(3)};${clamp(3)}`, title) +
                    opt(pg.caption, `${txt(7.5, withAlpha(on, 0.86))}margin-top:${px(4)};${clamp(2)}`),
                ),
            ),
        );
      }
      default:
        return page(
          '#000',
          img(pg.src) +
            div(`position:absolute;inset:0;background:linear-gradient(180deg, ${shade(p, 0)} 25%, ${shade(p, 0.3)} 55%, ${shade(p, 0.86)} 100%)`, '') +
            tag +
            div(
              `position:absolute;left:${px(18)};right:${px(18)};bottom:${px(16)}`,
              div(`display:flex;align-items:center;gap:${px(6)}`, div(`flex:none;width:${px(14)};height:${px(0.7)};background:rgba(255,255,255,.9)`, '') + div(label(6, 'rgba(255,255,255,.9)'), [eyebrow, o.kicker ? esc(o.kicker) : null].filter(Boolean).join(' · '))) +
                div(`${display(24, '#fff')}margin-top:${px(5)};${clamp(2)}`, title) +
                opt(pg.caption, `${txt(8.5, 'rgba(255,255,255,.88)')}margin-top:${px(4)};max-width:80%;${clamp(2)}`),
            ),
        );
    }
  };

  const feature = (pg: Page, i: number) => {
    const left = i % 2 === 1;
    const framed = o.template === 'editorial';
    const photoSide = left ? 'left' : 'right';
    const panelSide = left ? 'right' : 'left';
    return page(
      s.bg,
      box(pg.src, framed ? `${photoSide}:${px(9)};top:${px(9)};bottom:${px(9)};width:54%;border-radius:${px(7)}` : `${photoSide}:0;top:0;bottom:0;width:56%`) +
        div(
          `position:absolute;${panelSide}:0;top:0;bottom:0;width:${framed ? 42 : 44}%;padding:0 ${px(16)};display:flex;flex-direction:column;justify-content:center`,
          div(label(6, s.accent), eyebrow) +
            div(`${display(15, s.ink)}margin-top:${px(4)};${clamp(3)}`, esc(pg.title)) +
            div(`width:${px(14)};height:${px(0.7)};background:${s.accent};margin-top:${px(7)}`, '') +
            opt(pg.body, `${txt(7.5, s.muted, 1.5)}margin-top:${px(7)};${clamp(6)}`),
        ) +
        div(`position:absolute;bottom:${px(10)};${panelSide}:${px(16)};${label(5.5, s.muted)}`, num(i)),
    );
  };

  const pair = (pg: Page, i: number) => {
    const ph = H * 0.62;
    const cell = (src: string) => div(`position:relative;flex:1;border-radius:${px(4)};overflow:hidden`, img(src));
    return page(
      s.bg,
      div(`position:absolute;left:${px(12)};right:${px(12)};top:${px(12)};height:${px(ph)};display:flex;gap:${px(4)}`, cell(pg.src) + cell(pg.src2!)) +
        div(`position:absolute;left:${px(14)};right:${px(40)};top:${px(12 + ph + 6)}`, div(`${display(13, s.ink)}${clamp(1)}`, esc(pg.title)) + opt(pg.caption, `${txt(7.5, s.muted)}margin-top:${px(1.5)};${clamp(1)}`)) +
        div(`position:absolute;right:${px(14)};bottom:${px(11)};${label(5.5, s.muted)}`, num(i)),
    );
  };

  const text = (pg: Page) => {
    const framed = o.template === 'editorial';
    const n = pg.facts?.length ?? 0;
    const right = framed ? 320 * 0.32 + 23 : 320 * 0.34 + 14;
    const facts = n
      ? div(
          `display:flex;flex-wrap:wrap;row-gap:${px(4)}`,
          pg.facts!.map((f) => div(`width:50%;padding-right:${px(6)};box-sizing:border-box`, div(`${display(f.value.length > 12 ? 8.5 : 10, s.ink)}${clamp(1)}`, esc(f.value)) + div(`${label(5, s.muted)}margin-top:${px(1)}`, esc(f.label)))).join(''),
        )
      : '';
    return page(
      s.bg,
      box(pg.src, framed ? `right:${px(9)};top:${px(9)};bottom:${px(9)};width:32%;border-radius:${px(7)}` : 'right:0;top:0;bottom:0;width:34%') +
        div(
          `position:absolute;left:${px(16)};top:${px(15)};bottom:${px(14)};right:${px(right)};display:flex;flex-direction:column;justify-content:space-between`,
          div(
            'min-height:0',
            div(label(6, s.accent), eyebrow) + div(`${display(15, s.ink)}margin-top:${px(3)};${clamp(2)}`, esc(pg.title)) + opt(pg.body, `${txt(7.5, s.muted, 1.5)}margin-top:${px(5)};${clamp(n > 2 ? 4 : n ? 6 : 8)}`),
          ) + facts,
        ),
    );
  };

  // The Thank you page: a big thank-you, Claude's next-step line, then "Get in touch" with the
  // sender's name, company, email, phone and website.
  const closing = (pg: Page) => {
    const onBold = o.template === 'bold';
    const fg = onBold ? p.onAccent : '#FFFFFF';
    const who = o.sender ? (o.sender.company ? `${o.sender.name} · ${o.sender.company}` : o.sender.name) : '';
    const items = o.sender
      ? contactItems(o.sender)
          .map((it) =>
            div(
              'display:flex;flex-direction:column;align-items:center;min-width:0',
              div(label(4.8, withAlpha(fg, 0.62)), esc(it.label)) + div(`${txt(7.5, fg)}margin-top:${px(1)};max-width:100%;${clamp(1)}`, esc(it.value)),
            ),
          )
          .join('')
      : '';
    return page(
      '#000',
      img(pg.src) +
        div(`position:absolute;inset:0;background:${onBold ? withAlpha(p.accent, 0.9) : shade(p, 0.76)}`, '') +
        div(
          `position:absolute;inset:0;padding:0 ${px(24)};display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center`,
          div(label(5.5, withAlpha(fg, 0.78)), [eyebrow, o.kicker ? esc(o.kicker) : null].filter(Boolean).join(' · ')) +
            div(`${display(28, fg)}margin-top:${px(3)};${clamp(2)}`, esc(pg.title)) +
            opt(pg.caption, `${txt(8, withAlpha(fg, 0.88))}margin-top:${px(3)};max-width:86%;${clamp(2)}`) +
            (o.sender
              ? div(
                  `display:flex;flex-direction:column;align-items:center;align-self:stretch;margin-top:${px(10)}`,
                  div(`width:${px(18)};height:${px(0.7)};background:${withAlpha(fg, 0.5)}`, '') +
                    div(`${label(5.5, withAlpha(fg, 0.7))}margin-top:${px(7)}`, 'Get in touch') +
                    div(`${semi(9, fg)}margin-top:${px(3)}`, esc(who)) +
                    div(`display:flex;justify-content:center;gap:${px(14)};margin-top:${px(6)};max-width:100%`, items),
                )
              : ''),
        ),
    );
  };

  const photoSlide = (pg: Page, i: number) => {
    const title = esc(pg.title);
    const short = pg.caption ? 1 : 2;
    switch (o.template) {
      case 'editorial': {
        const imgH = H * 0.64;
        return page(
          p.bg,
          box(pg.src, `left:${px(9)};top:${px(9)};right:${px(9)};height:${px(imgH)};border-radius:${px(8)}`) +
            div(
              `position:absolute;left:${px(15)};right:${px(44)};top:${px(9 + imgH + (pg.caption ? 6 : 9))}`,
              div(label(6.5, p.accent), eyebrow) + div(`${display(14, p.ink)}margin-top:${px(2)};${clamp(short)}`, title) + opt(pg.caption, `${txt(8, p.muted)}margin-top:${px(1)};${clamp(1)}`),
            ) +
            div(`position:absolute;right:${px(15)};bottom:${px(11)};font-family:DFDisplay,sans-serif;font-size:${px(12 * face.scale)};color:${withAlpha(p.muted, 0.8)}`, num(i)),
        );
      }
      case 'split':
        return page(
          p.bg,
          box(pg.src, 'right:0;top:0;bottom:0;width:56%') +
            div(
              `position:absolute;left:0;top:0;bottom:0;width:44%;padding:${px(14)};display:flex;flex-direction:column;justify-content:space-between`,
              div(`font-family:DFDisplay,sans-serif;font-size:${px(30 * face.scale)};line-height:${px(32 * face.scale)};color:${p.accent};opacity:.3`, num(i)) +
                div(
                  '',
                  div(`width:${px(16)};height:${px(3)};border-radius:${px(2)};background:${p.accent}`, '') +
                    div(`${label(6, p.muted)}margin-top:${px(7)}`, eyebrow) +
                    div(`${display(13, p.ink)}margin-top:${px(2)};${clamp(3)}`, title) +
                    opt(pg.caption, `${txt(8, p.muted)}margin-top:${px(4)};${clamp(3)}`),
                ),
            ),
        );
      case 'bold':
        return page(
          p.accent,
          box(pg.src, `left:0;top:0;right:0;height:66%`) +
            pill(i) +
            div(
              `position:absolute;left:${px(14)};right:${px(14)};top:66%;bottom:0;display:flex;flex-direction:column;justify-content:center`,
              div(label(6.5, withAlpha(p.onAccent, 0.8)), eyebrow) +
                div(`${display(14, p.onAccent)}margin-top:${px(1)};${clamp(short)}`, title) +
                opt(pg.caption, `${txt(8, withAlpha(p.onAccent, 0.85))}margin-top:${px(1)};${clamp(1)}`),
            ),
        );
      default:
        return page(
          '#000',
          img(pg.src) +
            div(`position:absolute;left:0;right:0;bottom:0;height:60%;background:linear-gradient(180deg, ${shade(p, 0)} 0%, ${shade(p, 0.78)} 100%)`, '') +
            pill(i) +
            div(
              `position:absolute;left:${px(14)};right:${px(14)};bottom:${px(12)}`,
              div(label(7, 'rgba(255,255,255,.85)'), eyebrow) + div(`${display(16, '#fff')}margin-top:${px(2)};${clamp(2)}`, title) + opt(pg.caption, `${txt(8.5, 'rgba(255,255,255,.88)')}margin-top:${px(3)};${clamp(2)}`),
            ),
        );
    }
  };

  const slide = (pg: Page, i: number) => {
    switch (pg.layout) {
      case 'cover':
        return cover(pg);
      case 'feature':
        return feature(pg, i);
      case 'pair':
        return pg.src2 ? pair(pg, i) : photoSlide(pg, i);
      case 'text':
        return text(pg);
      case 'closing':
        return closing(pg);
      default:
        return photoSlide(pg, i);
    }
  };

  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: 720pt 405pt; margin: 0; }
    ${o.fonts}
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; font-family: DFSans, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .page { position: relative; width: 960px; height: 540px; overflow: hidden; page-break-after: always; }
    .page:last-child { page-break-after: auto; }
    img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    ${photoCss}
    .brand { position: absolute; background: #fff; font-family: DFSans, sans-serif; font-weight: 600; display: flex; align-items: center; max-width: 64%; white-space: nowrap; overflow: hidden; }
    .brand i { flex: none; display: inline-block; }
    .brand span { overflow: hidden; text-overflow: ellipsis; }
  </style><title>${esc(`${client.name} — ${deck}`)}</title></head><body>${pages.map(slide).join('')}</body></html>`;
}

/** The app's sans font name: the 'modern' title face uses it, so the PDF falls back to sans-serif for it. */
const TYPE_SANS = resolveDesign({ palette: 'brand', type: 'modern' }, undefined).face.font;

/** PDF page size in points: 960 x 540 CSS px at 0.75 pt per px. */
const PAGE_PT = { w: 720, h: 405 } as const;

/** Where the PDF went: saved in Downloads (Android) under `name`, or handed to the share sheet. */
export type PdfResult = { savedTo: 'downloads'; name: string; open: () => Promise<void> } | { savedTo: 'shared' };

/**
 * Builds the deck as a real PDF (one 16:9 page per slide).
 * - Android 10+: saves it straight into the phone's Downloads folder.
 * - iOS and older Android: opens the share sheet, where "Save to Files" is the download.
 * - Web: opens the print dialog.
 */
/** The PDF being made, if any (see downloadDeckPdf). */
let pdfQueue: Promise<unknown> = Promise.resolve();

export function downloadDeckPdf(...args: Parameters<typeof makeDeckPdf>): Promise<PdfResult> {
  // Android's print engine fails ("error while writing the PDF data") when two PDFs are made at
  // once, e.g. a second tap while the first is still running: run them one after another.
  const job = pdfQueue.then(() => makeDeckPdf(...args));
  pdfQueue = job.catch(() => undefined);
  return job;
}

type PdfOptions = {
  /** The deck's name. */
  deck?: string;
  /** The deck type ("Proposal"), on the cover. */
  kind?: string;
  onReady?: () => void;
  brand?: PdfBrand;
  template?: TemplateId;
  design?: DeckDesign | null;
  /** Who sent it: the contact section of the Thank you page. */
  sender?: DeckSender | null;
};

async function makeDeckPdf(client: { name: string }, slides: DeckSlide[], { deck = 'Portfolio', kind = '', onReady, brand = null, template = 'classic', design = null, sender = null }: PdfOptions = {}): Promise<PdfResult> {
  // Decks repeat photos: read and encode each one once, then reuse it for every slide.
  const all = slides.flatMap((s) => (s.source2 ? [s.source, s.source2] : [s.source]));
  const unique = [...new Map(all.map((src) => [src.id, src] as const)).values()];
  const [uris, fonts] = await Promise.all([
    Promise.all(unique.map(async (src) => [src.id, await toDataUri(src)] as const)).then((e) => new Map(e)),
    fontCss(design?.type ?? 'modern'),
  ]);
  const pages: Page[] = slides.map((s, i) => ({
    src: uris.get(s.source.id)!,
    src2: s.source2 ? uris.get(s.source2.id) : undefined,
    title: s.title,
    caption: s.caption,
    layout: layoutOf(s, i),
    body: s.body,
    facts: s.facts,
  }));
  const doc = html(client, deck, pages, { brand, template, design, kicker: kind, sender, fonts });
  if (Platform.OS === 'web') {
    onReady?.();
    await printOnWeb(doc, [...uris.values()]);
    return { savedTo: 'shared' };
  }
  // Ask for the PDF bytes and save them in the app's own cache under a readable name. The print
  // module's own output folder can't be read by the share sheet (Expo Go: "Not allowed to read file").
  // Android sizes the page in points (72/in) while the HTML is laid out in CSS px (96/in):
  // 720 x 405 pt is exactly the 960 x 540 px slide, so each slide fills one 16:9 page edge to edge.
  const { base64 } = await Print.printToFileAsync({ html: doc, width: PAGE_PT.w, height: PAGE_PT.h, base64: true });
  if (!base64) throw new Error('The PDF could not be generated');
  const name = `${client.name} - ${deck}.pdf`.replace(/[\\/:*?"<>|]+/g, '');
  const pdf = new File(Paths.cache, name);
  if (pdf.exists) pdf.delete();
  pdf.create();
  await pdf.write(base64, { encoding: 'base64' });

  const downloads = Platform.OS === 'android' ? SaveToDownloadsModule : null;
  if (downloads?.isAvailable) {
    const saved = await downloads.save(pdf.uri, name, 'application/pdf');
    onReady?.();
    return { savedTo: 'downloads', name: saved.name, open: () => downloads.open(saved.uri, 'application/pdf') };
  }

  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  onReady?.();
  // Let the closed menu be drawn before Android's share sheet pauses the app.
  await new Promise((resolve) => setTimeout(resolve, 250));
  await Sharing.shareAsync(pdf.uri, {
    mimeType: 'application/pdf',
    UTI: 'com.adobe.pdf',
    dialogTitle: `${client.name} — ${deck} (PDF)`,
  });
  return { savedTo: 'shared' };
}

/**
 * Runs `make` (a downloadDeckPdf call) and reports the outcome through the screen's toast:
 * "Saved to Downloads" with Open on Android, or what went wrong.
 */
export async function downloadWithToast(make: () => Promise<PdfResult>, toast: (t: ToastMessage) => void) {
  try {
    const result = await make();
    if (result.savedTo !== 'downloads') return;
    toast({
      message: 'Saved to Downloads',
      action: {
        label: 'Open',
        onPress: () => void result.open().catch(() => toast({ message: 'No app on this phone opens PDFs', tone: 'error' })),
      },
    });
  } catch (e) {
    if (__DEV__) console.warn('[DriveFlow] PDF download failed:', e);
    toast({ message: e instanceof Error && e.message.startsWith('Allow') ? e.message : 'Could not create the PDF', tone: 'error' });
  }
}
