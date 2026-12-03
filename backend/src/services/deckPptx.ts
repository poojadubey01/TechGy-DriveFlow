import pptxgen from 'pptxgenjs';
import sharp from 'sharp';

import type { DeckDesign, SlideLayout, TemplateId } from '../domain/catalog.js';
import { BODY_FONT, deckLook, type Palette } from '../domain/deckLook.js';
import type { SlideRow } from '../db/schema.js';

/*
 * The deck as a PowerPoint file: every title, caption, paragraph and fact is a real text box and
 * every photo a real picture, so it opens fully editable in PowerPoint, Keynote and Google Slides.
 * Drawn on the app's 320 x 180 slide grid (frontend/src/components/SlideView.tsx, same numbers),
 * on a 13.333 x 7.5 in widescreen page: one grid unit is 1/24 in, and 1 unit of type is 3 pt.
 */

// The package's types say CommonJS while Node loads its ES build, where the class is the default export.
const PptxGenJS = ((pptxgen as unknown as { default?: unknown }).default ?? pptxgen) as unknown as typeof pptxgen.default;
type Pres = InstanceType<typeof PptxGenJS>;
type Slide = ReturnType<Pres['addSlide']>;

const U = 13.333 / 320;
const PT = 3;
const GRID_W = 320;
const GRID_H = 180;
/** Photo pixels per grid unit (a full-page photo is 1600 x 900). */
const PX = 5;

export type PptxSender = { name: string; email: string; company?: string; phone?: string; website?: string };

export type PptxInput = {
  title: string;
  /** "Portfolio", "Proposal"… shown on the cover. */
  kind: string;
  clientName: string;
  template: TemplateId;
  design: DeckDesign | null;
  slides: readonly SlideRow[];
  sender: PptxSender;
  /** The brand kit, when it's on. */
  brand: { name: string; accent: string } | null;
  /** A photo's JPEG on disk (the 1600 px copy), or null when it's gone from Drive. */
  photoFile: (photoId: string) => Promise<string | null>;
};

type Box = { x: number; y: number; w: number; h: number };
type Run = { text: string; size: number; color: string; alpha?: number; font?: string; bold?: boolean; upper?: boolean; spacing?: number; lh?: number; before?: number };

const hex = (c: string) => c.replace('#', '').slice(0, 6).toUpperCase();
const transparency = (alpha = 1) => Math.round((1 - alpha) * 100);
const inch = (b: Box) => ({ x: b.x * U, y: b.y * U, w: b.w * U, h: b.h * U });

/* Text measuring. PowerPoint can't cut text off with "…" like the app does, so the file checks how much room
   each text needs and makes space for it (or sets it a little smaller). Widths are the fonts' average letter
   widths in em, measured from the font files, with a few per cent spare for fallback fonts. */
type Metrics = { letter: number; upper: number; space: number };
const METRICS: Record<string, Metrics> = {
  'Playfair Display': { letter: 0.505, upper: 0.6, space: 0.244 },
  'Cormorant Garamond': { letter: 0.435, upper: 0.58, space: 0.234 },
};
const SANS: Metrics = { letter: 0.53, upper: 0.63, space: 0.17 };
const SANS_BOLD: Metrics = { letter: 0.545, upper: 0.64, space: 0.178 };
const SPARE = 1.05;

const present = (runs: readonly (Run | null | false | undefined)[]) => runs.filter((r): r is Run => !!r && r.text.trim().length > 0);

function linesOf(r: Run, w: number): number {
  const m = METRICS[r.font ?? BODY_FONT] ?? (r.bold ? SANS_BOLD : SANS);
  const spacing = r.spacing ?? 0;
  const letter = ((r.upper ? m.upper : m.letter) * SPARE + spacing) * r.size;
  const space = (m.space * SPARE + spacing) * r.size;
  let lines = 0;
  for (const para of r.text.split('\n')) {
    lines++;
    let x = 0;
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const ww = word.length * letter;
      if (x > 0 && x + space + ww > w) {
        lines++;
        x = ww;
      } else x += (x > 0 ? space : 0) + ww;
    }
  }
  return lines;
}

/** How tall (in grid units) a stack of paragraphs is when wrapped to width `w`. */
export function textHeight(runs: readonly Run[], w: number): number {
  return runs.reduce((h, r, i) => h + (i > 0 ? (r.before ?? 0) : 0) + linesOf(r, w) * r.size * (r.lh ?? 1.3), 0);
}

/** The runs, set smaller (down to 70%) only if they would not fit the box otherwise. */
function fitted(runs: readonly Run[], b: Box): Run[] {
  for (let k = 1; k > 0.7; k -= 0.04) {
    const scaled = k === 1 ? [...runs] : runs.map((r) => ({ ...r, size: r.size * k, before: (r.before ?? 0) * k }));
    if (textHeight(scaled, b.w) <= b.h) return scaled;
  }
  return runs.map((r) => ({ ...r, size: r.size * 0.7, before: (r.before ?? 0) * 0.7 }));
}

/** The layout a slide is drawn with (same rules as the app's layoutOf). */
export function pptxLayout(s: SlideRow, index: number): SlideLayout {
  if (index === 0) return 'cover';
  const l = s.layout ?? 'photo';
  if (l === 'cover') return 'photo';
  if (l === 'pair' && !s.photo2Id) return 'photo';
  if ((l === 'feature' || l === 'text') && !s.body) return 'photo';
  return l;
}

/** A vertical wash in one colour, from `stops` [position 0-1, opacity 0-1], as a stretchable PNG. */
async function wash(color: string, stops: readonly (readonly [number, number])[]): Promise<string> {
  const n = Number.parseInt(hex(color), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const rows = 256;
  const buf = Buffer.alloc(2 * rows * 4);
  for (let y = 0; y < rows; y++) {
    const at = y / (rows - 1);
    let a = stops[0]![1];
    for (let i = 1; i < stops.length; i++) {
      const [p0, a0] = stops[i - 1]!;
      const [p1, a1] = stops[i]!;
      if (at >= p0 && at <= p1) a = a0 + ((a1 - a0) * (at - p0)) / Math.max(1e-6, p1 - p0);
      else if (at > p1) a = a1;
    }
    for (let x = 0; x < 2; x++) buf.set([r, g, b, Math.round(a * 255)], (y * 2 + x) * 4);
  }
  const png = await sharp(buf, { raw: { width: 2, height: rows, channels: 4 } }).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}

/** Builds the .pptx file. */
export async function deckPptx(input: PptxInput): Promise<Buffer> {
  const { palette: p, face } = deckLook(input.design, input.brand?.accent ?? null);
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = input.title;
  pptx.subject = `${input.clientName} · ${input.kind}`;
  pptx.author = input.sender.name;
  if (input.sender.company) pptx.company = input.sender.company;

  // Each photo is cropped to the exact shape of its frame, so it fills it like the app does.
  const files = new Map<string, Promise<string | null>>();
  const fileOf = (id: string) => {
    let f = files.get(id);
    if (!f) files.set(id, (f = input.photoFile(id).catch(() => null)));
    return f;
  };
  const crop = async (id: string, b: Box): Promise<string | null> => {
    const file = await fileOf(id);
    if (!file) return null;
    try {
      const jpg = await sharp(file).rotate().resize(Math.round(b.w * PX), Math.round(b.h * PX), { fit: 'cover', position: 'centre' }).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
      return `data:image/jpeg;base64,${jpg.toString('base64')}`;
    } catch {
      return null;
    }
  };

  const display = (size: number) => ({ font: face.font, bold: face.bold, size: size * face.scale, lh: 1.14 });

  for (const [index, s] of input.slides.entries()) {
    const slide = pptx.addSlide();
    const kind = pptxLayout(s, index);
    const total = input.slides.length;
    const num = String(index + 1).padStart(2, '0');

    const photo = async (id: string, b: Box, name = 'Photo') => {
      const data = await crop(id, b);
      if (data) slide.addImage({ data, ...inch(b), objectName: name });
      else slide.addShape(pptx.ShapeType.rect, { ...inch(b), fill: { color: hex(p.line) }, line: { type: 'none' }, objectName: `${name} (missing from Drive)` });
    };
    const rect = (b: Box, color: string, alpha = 1, name?: string) =>
      slide.addShape(pptx.ShapeType.rect, { ...inch(b), fill: { color: hex(color), transparency: transparency(alpha) }, line: { type: 'none' }, ...(name ? { objectName: name } : {}) });
    const overlay = async (b: Box, color: string, stops: readonly (readonly [number, number])[]) => slide.addImage({ data: await wash(color, stops), ...inch(b), objectName: 'Shade' });
    /** One text box holding a stack of paragraphs (so they stay together when edited). Returns the height the text takes. */
    const text = (b: Box, runs: readonly (Run | null | false | undefined)[], opts: { align?: 'left' | 'center' | 'right'; valign?: 'top' | 'middle' | 'bottom'; name?: string } = {}) => {
      const shown = present(runs);
      if (!shown.length) return 0;
      const list = fitted(shown, b);
      slide.addText(
        list.map((r, i) => ({
          text: r.upper ? r.text.toUpperCase() : r.text,
          options: {
            fontFace: r.font ?? BODY_FONT,
            fontSize: Math.round(r.size * PT * 10) / 10,
            bold: r.bold ?? false,
            color: hex(r.color),
            transparency: transparency(r.alpha),
            charSpacing: r.spacing ? Math.round(r.size * PT * r.spacing * 10) / 10 : 0,
            // Exact spacing in points, like the app's CSS line heights (PowerPoint's percentages are of 1.2 em).
            lineSpacing: Math.round(r.size * PT * (r.lh ?? 1.3) * 10) / 10,
            paraSpaceBefore: i > 0 ? Math.round((r.before ?? 0) * PT) : 0,
            breakLine: i < list.length - 1,
          },
        })),
        { ...inch(b), margin: 0, align: opts.align ?? 'left', valign: opts.valign ?? 'top', fit: 'shrink', ...(opts.name ? { objectName: opts.name } : {}) },
      );
      return Math.min(b.h, textHeight(list, b.w));
    };
    const label = (t: string, size: number, color: string, alpha = 1, before = 0): Run => ({ text: t, size, color, alpha, bold: true, upper: true, spacing: 0.16, before });
    const body = (t: string | null | undefined, size: number, color: string, alpha = 1, before = 0, lh = 1.42): Run | null => (t ? { text: t, size, color, alpha, lh, before } : null);
    const title = (t: string, size: number, color: string, before = 0): Run => ({ text: t, color, before, ...display(size) });
    const pageNo = (b: Box, color: string, align: 'left' | 'right') => text(b, [label(num, 5.5, color)], { align, valign: 'bottom', name: 'Page number' });

    const eyebrow = input.clientName;
    const kicker = input.kind;
    const topLine = input.brand?.name ?? eyebrow;
    const kickerLine = [input.brand ? eyebrow : null, kicker].filter(Boolean).join(' · ');

    /* ------------------------------------------------------------ covers */
    if (kind === 'cover') {
      if (input.template === 'editorial') {
        slide.background = { color: hex(p.bg) };
        const bandTop = GRID_H * 0.53;
        const ruleTop = 11 + 7.5 * 1.35 + 2.5;
        text({ x: 14, y: 9, w: 180, h: 12 }, [{ text: topLine, size: 7.5, color: p.ink, bold: true }], { valign: 'middle' });
        text({ x: 160, y: 9, w: 146, h: 12 }, [label(kickerLine, 5.5, p.muted)], { align: 'right', valign: 'middle' });
        rect({ x: 14, y: ruleTop, w: 292, h: 0.7 }, p.line, 1, 'Rule');
        text({ x: 22, y: ruleTop + 1, w: 276, h: bandTop - ruleTop - 5 }, [title(input.title, 19, p.ink), body(s.caption, 7.5, p.muted, 1, 3)], { align: 'center', valign: 'middle', name: 'Title' });
        await photo(s.photoId, { x: 14, y: bandTop, w: 292, h: GRID_H - bandTop - 14 }, 'Cover photo');
      } else if (input.template === 'split') {
        slide.background = { color: hex(p.bg) };
        const pw = GRID_W * 0.58;
        await photo(s.photoId, { x: GRID_W - pw, y: 0, w: pw, h: GRID_H }, 'Cover photo');
        const lw = GRID_W - pw - 28;
        text({ x: 14, y: 12, w: lw, h: 14 }, [{ text: topLine, size: 8, color: p.accent, bold: true }]);
        // Like the app, the title block sits at the bottom with the accent bar just above it.
        const used = text({ x: 14, y: 36, w: lw, h: GRID_H - 50 }, [label(kickerLine, 5.5, p.muted), title(input.title, 17, p.ink, 3), body(s.caption, 7.5, p.muted, 1, 4)], { valign: 'bottom', name: 'Title' });
        rect({ x: 14, y: GRID_H - 14 - used - (kickerLine ? 7 : 3) - 2.5, w: 16, h: 2.5 }, p.accent, 1, 'Accent');
      } else if (input.template === 'bold') {
        slide.background = { color: hex(p.accent) };
        const pw = GRID_W * 0.46;
        await photo(s.photoId, { x: GRID_W - 12 - pw, y: 12, w: pw, h: GRID_H - 24 }, 'Cover photo');
        const lw = GRID_W * 0.42;
        text({ x: 16, y: 12, w: lw, h: 14 }, [{ text: topLine, size: 8, color: p.onAccent, alpha: 0.92, bold: true }]);
        text({ x: 16, y: 40, w: lw, h: GRID_H - 54 }, [label(kickerLine, 5.5, p.onAccent, 0.78), title(input.title, 20, p.onAccent, 3), body(s.caption, 7.5, p.onAccent, 0.86, 4)], { valign: 'bottom', name: 'Title' });
      } else {
        // classic: full-bleed photo, the title over a soft fade.
        slide.background = { color: '000000' };
        await photo(s.photoId, { x: 0, y: 0, w: GRID_W, h: GRID_H }, 'Cover photo');
        await overlay({ x: 0, y: 0, w: GRID_W, h: GRID_H }, p.shade, [
          [0, 0],
          [0.25, 0],
          [0.55, 0.3],
          [1, 0.86],
        ]);
        if (input.brand) {
          const w = Math.min(GRID_W * 0.64, 26 + input.brand.name.length * 6);
          slide.addText(input.brand.name, {
            ...inch({ x: 12, y: 12, w, h: 22 }),
            shape: pptx.ShapeType.roundRect,
            rectRadius: 0.5,
            fill: { color: 'FFFFFF' },
            color: hex(p.accent),
            fontFace: BODY_FONT,
            fontSize: 10.5 * PT,
            bold: true,
            align: 'center',
            valign: 'middle',
            margin: 0,
            objectName: 'Brand',
          });
        }
        text({ x: 18, y: 40, w: 284, h: GRID_H - 56 }, [label(`— ${[eyebrow, kicker].filter(Boolean).join(' · ')}`, 6, '#FFFFFF', 0.9), title(input.title, 24, '#FFFFFF', 5), body(s.caption, 8.5, '#FFFFFF', 0.88, 4)], { valign: 'bottom', name: 'Title' });
      }
      continue;
    }

    /* ---------------------------------------------------- shared layouts */
    const bold = input.template === 'bold';
    const surf = surfaceOf(input.template, p);
    const framed = input.template === 'editorial';

    if (kind === 'feature') {
      slide.background = { color: hex(surf.bg) };
      const photoLeft = index % 2 === 1;
      const pw = GRID_W * (framed ? 0.54 : 0.56);
      const pb = framed ? { x: photoLeft ? 9 : GRID_W - 9 - pw, y: 9, w: pw, h: GRID_H - 18 } : { x: photoLeft ? 0 : GRID_W - pw, y: 0, w: pw, h: GRID_H };
      await photo(s.photoId, pb);
      const panel = GRID_W * (framed ? 0.42 : 0.44);
      const px = photoLeft ? GRID_W - panel : 0;
      text({ x: px + 16, y: 14, w: panel - 32, h: GRID_H - 30 }, [label(eyebrow, 6, surf.accent, surf.accentAlpha), title(s.title, 15, surf.ink, 4), { text: '—', size: 7.5, color: surf.accent, alpha: surf.accentAlpha, before: 4 }, body(s.body, 7.5, surf.muted, surf.mutedAlpha, 4, 1.5)], { valign: 'middle', name: 'Text' });
      pageNo({ x: px + 16, y: GRID_H - 22, w: panel - 32, h: 12 }, surf.muted, photoLeft ? 'right' : 'left');
      continue;
    }

    if (kind === 'pair' && s.photo2Id) {
      slide.background = { color: hex(surf.bg) };
      const top = 12;
      const ph = GRID_H * 0.62;
      const w = (GRID_W - 24 - 4) / 2;
      await photo(s.photoId, { x: 12, y: top, w, h: ph }, 'Photo 1');
      await photo(s.photo2Id, { x: 12 + w + 4, y: top, w, h: ph }, 'Photo 2');
      text({ x: 14, y: top + ph + 6, w: 266, h: GRID_H - top - ph - 12 }, [title(s.title, 13, surf.ink), body(s.caption, 7.5, surf.muted, surf.mutedAlpha, 1.5)], { name: 'Text' });
      pageNo({ x: GRID_W - 54, y: GRID_H - 23, w: 40, h: 12 }, surf.muted, 'right');
      continue;
    }

    if (kind === 'text') {
      slide.background = { color: hex(surf.bg) };
      const pw = GRID_W * (framed ? 0.32 : 0.34);
      await photo(s.photoId, framed ? { x: GRID_W - 9 - pw, y: 9, w: pw, h: GRID_H - 18 } : { x: GRID_W - pw, y: 0, w: pw, h: GRID_H });
      const right = framed ? pw + 23 : pw + 14;
      const w = GRID_W - 16 - right;
      const facts = s.facts ?? [];
      const rows = Math.ceil(facts.length / 2);
      const factsH = rows ? rows * 21 + (rows - 1) * 4 : 0;
      text({ x: 16, y: 15, w, h: GRID_H - 29 - factsH - (rows ? 8 : 0) }, [label(eyebrow, 6, surf.accent, surf.accentAlpha), title(s.title, 15, surf.ink, 3), body(s.body, 7.5, surf.muted, surf.mutedAlpha, 5, 1.5)], { name: 'Text' });
      facts.forEach((f, i) => {
        const fx = 16 + (i % 2) * (w / 2);
        const fy = GRID_H - 14 - factsH + Math.floor(i / 2) * 25;
        text({ x: fx, y: fy, w: w / 2 - 6, h: 21 }, [title(f.value, 10, surf.ink), label(f.label, 5, surf.muted, 1, 1)], { name: `Fact ${i + 1}` });
      });
      continue;
    }

    if (kind === 'closing') {
      // The Thank you page: the thank-you, a next step, then "Get in touch" with the sender's details.
      slide.background = { color: '000000' };
      await photo(s.photoId, { x: 0, y: 0, w: GRID_W, h: GRID_H }, 'Background photo');
      rect({ x: 0, y: 0, w: GRID_W, h: GRID_H }, bold ? p.accent : p.shade, bold ? 0.9 : 0.76, 'Shade');
      const fg = bold ? p.onAccent : '#FFFFFF';
      const sd = input.sender;
      const contacts = [sd.email, sd.phone, sd.website].filter(Boolean).join('     ·     ');
      text(
        { x: 24, y: 10, w: GRID_W - 48, h: GRID_H - 20 },
        [
          label([eyebrow, kicker].filter(Boolean).join(' · '), 5.5, fg, 0.78),
          title(s.title, 28, fg, 3),
          body(s.caption, 8, fg, 0.88, 3),
          { text: '—', size: 8, color: fg, alpha: 0.5, before: 8 },
          label('Get in touch', 5.5, fg, 0.7, 4),
          { text: sd.company ? `${sd.name} · ${sd.company}` : sd.name, size: 9, color: fg, bold: true, before: 3 },
          body(contacts, 7.5, fg, 1, 5),
        ],
        { align: 'center', valign: 'middle', name: 'Thank you' },
      );
      continue;
    }

    /* ------------------------------------------------------ photo slides */
    if (input.template === 'editorial') {
      slide.background = { color: hex(p.bg) };
      // The app cuts a long caption to one line; the file keeps all of it, so the photo gives up a little height instead.
      const runs = present([label(eyebrow, 6.5, p.accent), title(s.title, 14, p.ink, 2), body(s.caption, 8, p.muted, 1, 1)]);
      const gap = s.caption ? 6 : 9;
      const imgH = Math.max(GRID_H * 0.5, Math.min(GRID_H * 0.64, GRID_H - 9 - gap - textHeight(runs, 261) - 10));
      await photo(s.photoId, { x: 9, y: 9, w: GRID_W - 18, h: imgH });
      const top = 9 + imgH + gap;
      text({ x: 15, y: top, w: 261, h: GRID_H - 7 - top }, runs, { name: 'Text' });
      text({ x: GRID_W - 55, y: GRID_H - 27, w: 40, h: 16 }, [{ text: num, size: 12, color: p.muted, alpha: 0.8, font: face.font, bold: face.bold }], { align: 'right', valign: 'bottom', name: 'Page number' });
    } else if (input.template === 'split') {
      slide.background = { color: hex(p.bg) };
      const pw = GRID_W * 0.56;
      await photo(s.photoId, { x: GRID_W - pw, y: 0, w: pw, h: GRID_H });
      const lw = GRID_W - pw - 28;
      text({ x: 14, y: 10, w: lw, h: 40 }, [{ text: num, size: 30 * face.scale, color: p.accent, alpha: 0.3, font: face.font, bold: face.bold, lh: 1.05 }], { name: 'Page number' });
      const used = text({ x: 14, y: 54, w: lw, h: GRID_H - 68 }, [label(eyebrow, 6, p.muted), title(s.title, 13, p.ink, 2), body(s.caption, 8, p.muted, 1, 4)], { valign: 'bottom', name: 'Text' });
      rect({ x: 14, y: GRID_H - 14 - used - 7 - 3, w: 16, h: 3 }, p.accent, 1, 'Accent');
    } else if (input.template === 'bold') {
      slide.background = { color: hex(p.accent) };
      const imgH = GRID_H * 0.66;
      await photo(s.photoId, { x: 0, y: 0, w: GRID_W, h: imgH });
      pill(slide, pptx, `${index + 1} / ${total}`);
      text({ x: 14, y: imgH + 4, w: GRID_W - 28, h: GRID_H - imgH - 8 }, [label(eyebrow, 6.5, p.onAccent, 0.8), title(s.title, 14, p.onAccent, 1), body(s.caption, 8, p.onAccent, 0.85, 1)], { valign: 'middle', name: 'Text' });
    } else {
      slide.background = { color: '000000' };
      await photo(s.photoId, { x: 0, y: 0, w: GRID_W, h: GRID_H });
      await overlay({ x: 0, y: GRID_H * 0.4, w: GRID_W, h: GRID_H * 0.6 }, p.shade, [
        [0, 0],
        [1, 0.78],
      ]);
      pill(slide, pptx, `${index + 1} / ${total}`);
      text({ x: 14, y: 60, w: GRID_W - 28, h: GRID_H - 72 }, [label(eyebrow, 7, '#FFFFFF', 0.85), title(s.title, 16, '#FFFFFF', 2), body(s.caption, 8.5, '#FFFFFF', 0.88, 3)], { valign: 'bottom', name: 'Text' });
    }
  }

  const out = await pptx.write({ outputType: 'nodebuffer', compression: true });
  return out as Buffer;
}

/** The "3 / 12" pill at the top right of Classic and Bold photo slides. */
function pill(slide: Slide, pptx: Pres, page: string) {
  slide.addText(page, {
    ...inch({ x: GRID_W - 12 - 34, y: 12, w: 34, h: 20 }),
    shape: pptx.ShapeType.roundRect,
    rectRadius: 0.5,
    fill: { color: 'FFFFFF', transparency: 78 },
    color: 'FFFFFF',
    fontFace: BODY_FONT,
    fontSize: 9.5 * PT,
    bold: true,
    align: 'center',
    valign: 'middle',
    margin: 0,
    objectName: 'Page number',
  });
}

/** Colours of the shared layouts: Bold draws them on its colour, the rest on the page colour. */
function surfaceOf(template: TemplateId, p: Palette) {
  return template === 'bold'
    ? { bg: p.accent, ink: p.onAccent, muted: p.onAccent, mutedAlpha: 0.82, accent: p.onAccent, accentAlpha: 0.9 }
    : { bg: p.bg, ink: p.ink, muted: p.muted, mutedAlpha: 1, accent: p.accent, accentAlpha: 1 };
}

