import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Text, View, type ViewStyle } from 'react-native';

import type { Asset } from '@/data/clients';
import { contactItems, type DeckDesign, type DeckSender, layoutOf, resolveDesign, shade, type SlideFact, type SlideLayout, surfaceOf, withAlpha } from '@/data/deckDesign';
import type { TemplateId } from '@/data/templates';
import { fonts } from '@/theme/tokens';

type Props = {
  template: TemplateId;
  /** Palette and title typeface Claude chose for the deck; none = the brand look. */
  design?: DeckDesign | null;
  source: Asset;
  title: string;
  /** A line under the title (written by Claude); on the cover, the subtitle. */
  caption?: string | null;
  /** How the slide is laid out (data/deckDesign.ts). The first slide is always the cover. */
  layout?: SlideLayout | null;
  /** The second photo of a 'pair' slide. */
  source2?: Asset | null;
  /** The paragraph of a 'feature' or 'text' slide. */
  body?: string | null;
  /** Facts on a 'text' slide. */
  facts?: readonly SlideFact[] | null;
  /** Small line above the title (the client's name). */
  eyebrow: string;
  /** The deck type ("Proposal"), shown on the cover. */
  kicker?: string;
  /** Who sent the deck: the contact section of the Thank you page (the closing slide). */
  sender?: DeckSender | null;
  /** 0 = cover slide (shows the brand). */
  index: number;
  /** When set, shows the page number. */
  total?: number;
  brand: { name: string; accent: string } | null;
  width: number;
  /** Defaults to 16:9. Any height works (the Ready cover is taller). */
  height?: number;
  radius?: number;
  /** Bigger type for large covers. */
  textScale?: number;
  /** 1 for small thumbnails (titles stay on one line). */
  titleLines?: number;
};

const fill = { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 } as const;
const WHITE = '#FFFFFF';

/**
 * One slide in the deck's template, palette and title typeface. Designed on a 320 x 180 grid and
 * scaled to `width`, so the same slide works as a chat thumbnail, a preview page or the Ready cover.
 * Every template has its own cover; photo slides follow the template; 'feature', 'pair', 'text' and
 * 'closing' slides share a layout coloured by the template and palette.
 * Mirrors the PDF pages in lib/deckPdf.ts (same grid, same numbers).
 */
export function SlideView(props: Props) {
  const { template, design, source, source2, title, caption, body, facts, eyebrow, kicker, sender, index, total, brand, width, height, radius = 14, textScale = 1, titleLines = 2 } = props;
  const h = height ?? Math.round((width * 9) / 16);
  const u = width / 320; // spacing unit
  const t = u * textScale; // type unit
  const { palette: p, face } = resolveDesign(design, brand?.accent);
  const kind = layoutOf(props, index);
  const page = total ? `${index + 1} / ${total}` : null;
  const num = String(index + 1).padStart(2, '0');
  const frame = { width, height: h, borderRadius: radius, overflow: 'hidden' } as const;
  const inner = Math.max(4, radius - 6 * u);
  const hair = Math.max(1, 0.7 * u);
  /** Small screens keep titles on one line. */
  const cap = (n: number) => (titleLines < 2 ? 1 : n);

  const display = (size: number, color: string) => {
    const s = size * t * face.scale;
    return { fontFamily: face.font, fontSize: s, lineHeight: s * 1.14, letterSpacing: s * face.tracking, color };
  };
  const label = (size: number, color: string) => ({ fontFamily: fonts.semibold, fontSize: size * t, letterSpacing: size * t * 0.16, textTransform: 'uppercase', color, flexShrink: 1 }) as const;
  const text = (size: number, color: string, lh = 1.42) => ({ fontFamily: fonts.regular, fontSize: size * t, lineHeight: size * t * lh, color });
  const photo = (src: Asset, style: ViewStyle) => (
    <View style={[{ position: 'absolute', overflow: 'hidden' }, style]}>
      <Image source={src} style={fill} contentFit="cover" transition={150} accessible={false} />
    </View>
  );

  // Cover lines: the brand (or client) at the top, "Client · Proposal" above the title.
  const topLine = brand?.name ?? eyebrow;
  const kickerLine = [brand ? eyebrow : null, kicker].filter(Boolean).join(' · ');

  const tag = brand ? (
    <View
      style={{
        position: 'absolute',
        left: 12 * u,
        top: 12 * u,
        height: 22 * u,
        paddingHorizontal: 9 * u,
        borderRadius: 11 * u,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5 * u,
        backgroundColor: WHITE,
        // Long brand names stop before the page number on the right.
        maxWidth: '64%',
      }}
    >
      <View style={{ width: 6 * u, height: 6 * u, borderRadius: 3 * u, backgroundColor: p.accent }} />
      <Text style={{ fontFamily: fonts.semibold, fontSize: 10.5 * u, color: p.accent, flexShrink: 1 }} numberOfLines={1}>
        {brand.name}
      </Text>
    </View>
  ) : null;

  const pill = page ? (
    <View style={{ position: 'absolute', right: 12 * u, top: 12 * u, height: 20 * u, paddingHorizontal: 8 * u, borderRadius: 10 * u, justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.22)' }}>
      <Text style={{ fontFamily: fonts.semibold, fontSize: 9.5 * u, color: WHITE }}>{page}</Text>
    </View>
  ) : null;

  /* ------------------------------------------------------------- covers */

  if (kind === 'cover') {
    if (template === 'editorial') {
      const bandTop = h * 0.53;
      // The rule sits under the top line, which grows with `textScale` (the Ready cover).
      const ruleTop = 11 * u + 7.5 * t * 1.35 + 2.5 * u;
      return (
        <View style={{ ...frame, backgroundColor: p.bg }}>
          <View style={{ position: 'absolute', left: 14 * u, right: 14 * u, top: 11 * u, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 * u }}>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 7.5 * t, color: p.ink, flexShrink: 1 }} numberOfLines={1}>
              {topLine}
            </Text>
            <Text style={label(5.5, p.muted)} numberOfLines={1}>
              {kickerLine}
            </Text>
          </View>
          <View style={{ position: 'absolute', left: 14 * u, right: 14 * u, top: ruleTop, height: hair, backgroundColor: p.line }} />
          <View style={{ position: 'absolute', left: 22 * u, right: 22 * u, top: ruleTop + u, height: bandTop - ruleTop - 5 * u, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ ...display(19, p.ink), textAlign: 'center' }} numberOfLines={cap(2)}>
              {title}
            </Text>
            {caption ? (
              <Text style={{ ...text(7.5, p.muted), textAlign: 'center', marginTop: 3 * u }} numberOfLines={1}>
                {caption}
              </Text>
            ) : null}
          </View>
          {photo(source, { left: 14 * u, right: 14 * u, top: bandTop, bottom: 14 * u, borderRadius: inner })}
        </View>
      );
    }

    if (template === 'split') {
      return (
        <View style={{ ...frame, backgroundColor: p.bg }}>
          {photo(source, { right: 0, top: 0, bottom: 0, width: '58%' })}
          <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '42%', padding: 14 * u, justifyContent: 'space-between' }}>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 8 * t, color: p.accent }} numberOfLines={1}>
              {topLine}
            </Text>
            <View>
              <View style={{ width: 16 * u, height: 2.5 * u, borderRadius: 2 * u, backgroundColor: p.accent }} />
              {kickerLine ? (
                <Text style={{ ...label(5.5, p.muted), marginTop: 7 * u }} numberOfLines={1}>
                  {kickerLine}
                </Text>
              ) : null}
              <Text style={{ ...display(17, p.ink), marginTop: 3 * u }} numberOfLines={cap(3)}>
                {title}
              </Text>
              {caption ? (
                <Text style={{ ...text(7.5, p.muted), marginTop: 4 * u }} numberOfLines={2}>
                  {caption}
                </Text>
              ) : null}
            </View>
          </View>
        </View>
      );
    }

    if (template === 'bold') {
      const on = p.onAccent;
      return (
        <View style={{ ...frame, backgroundColor: p.accent }}>
          {photo(source, { right: 12 * u, top: 12 * u, bottom: 12 * u, width: '46%', borderRadius: inner })}
          <View style={{ position: 'absolute', left: 16 * u, top: 14 * u, bottom: 14 * u, width: '42%', justifyContent: 'space-between' }}>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 8 * t, color: withAlpha(on, 0.92) }} numberOfLines={1}>
              {topLine}
            </Text>
            <View>
              {kickerLine ? (
                <Text style={label(5.5, withAlpha(on, 0.78))} numberOfLines={1}>
                  {kickerLine}
                </Text>
              ) : null}
              <Text style={{ ...display(20, on), marginTop: 3 * u }} numberOfLines={cap(3)}>
                {title}
              </Text>
              {caption ? (
                <Text style={{ ...text(7.5, withAlpha(on, 0.86)), marginTop: 4 * u }} numberOfLines={2}>
                  {caption}
                </Text>
              ) : null}
            </View>
          </View>
        </View>
      );
    }

    // classic: full-bleed photo, the title over a soft fade.
    return (
      <View style={{ ...frame, backgroundColor: '#000' }}>
        <Image source={source} style={fill} contentFit="cover" transition={150} accessible={false} />
        <LinearGradient colors={[shade(p, 0), shade(p, 0.3), shade(p, 0.86)]} locations={[0.25, 0.55, 1]} style={fill} />
        {tag}
        <View style={{ position: 'absolute', left: 18 * u, right: 18 * u, bottom: 16 * u }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 * u }}>
            <View style={{ width: 14 * u, height: hair, backgroundColor: 'rgba(255,255,255,0.9)' }} />
            <Text style={label(6, 'rgba(255,255,255,0.9)')} numberOfLines={1}>
              {[eyebrow, kicker].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <Text style={{ ...display(24, WHITE), marginTop: 5 * u }} numberOfLines={cap(2)}>
            {title}
          </Text>
          {caption ? (
            <Text style={{ ...text(8.5, 'rgba(255,255,255,0.88)'), marginTop: 4 * u, maxWidth: '80%' }} numberOfLines={2}>
              {caption}
            </Text>
          ) : null}
        </View>
      </View>
    );
  }

  /* ------------------------------------------------------ shared layouts */

  const s = surfaceOf(template, p);

  if (kind === 'feature') {
    const photoLeft = index % 2 === 1;
    const framed = template === 'editorial';
    return (
      <View style={{ ...frame, backgroundColor: s.bg }}>
        {photo(
          source,
          framed
            ? { ...(photoLeft ? { left: 9 * u } : { right: 9 * u }), top: 9 * u, bottom: 9 * u, width: '54%', borderRadius: inner }
            : { ...(photoLeft ? { left: 0 } : { right: 0 }), top: 0, bottom: 0, width: '56%' },
        )}
        <View style={{ position: 'absolute', ...(photoLeft ? { right: 0 } : { left: 0 }), top: 0, bottom: 0, width: framed ? '42%' : '44%', paddingHorizontal: 16 * u, justifyContent: 'center' }}>
          <Text style={label(6, s.accent)} numberOfLines={1}>
            {eyebrow}
          </Text>
          <Text style={{ ...display(15, s.ink), marginTop: 4 * u }} numberOfLines={cap(3)}>
            {title}
          </Text>
          <View style={{ width: 14 * u, height: hair, backgroundColor: s.accent, marginTop: 7 * u }} />
          <Text style={{ ...text(7.5, s.muted, 1.5), marginTop: 7 * u }} numberOfLines={6}>
            {body}
          </Text>
        </View>
        {page ? <Text style={{ position: 'absolute', bottom: 10 * u, ...(photoLeft ? { right: 16 * u } : { left: 16 * u }), ...label(5.5, s.muted) }}>{num}</Text> : null}
      </View>
    );
  }

  if (kind === 'pair' && source2) {
    const top = 12 * u;
    const ph = h * 0.62;
    const r = Math.max(3, radius - 9 * u);
    return (
      <View style={{ ...frame, backgroundColor: s.bg }}>
        <View style={{ position: 'absolute', left: 12 * u, right: 12 * u, top, height: ph, flexDirection: 'row', gap: 4 * u }}>
          {[source, source2].map((src, i) => (
            <View key={i} style={{ flex: 1, borderRadius: r, overflow: 'hidden' }}>
              <Image source={src} style={fill} contentFit="cover" transition={150} accessible={false} />
            </View>
          ))}
        </View>
        <View style={{ position: 'absolute', left: 14 * u, right: 40 * u, top: top + ph + 6 * u }}>
          <Text style={display(13, s.ink)} numberOfLines={1}>
            {title}
          </Text>
          {caption ? (
            <Text style={{ ...text(7.5, s.muted), marginTop: 1.5 * u }} numberOfLines={1}>
              {caption}
            </Text>
          ) : null}
        </View>
        {page ? <Text style={{ position: 'absolute', right: 14 * u, bottom: 11 * u, ...label(5.5, s.muted) }}>{num}</Text> : null}
      </View>
    );
  }

  if (kind === 'text') {
    const framed = template === 'editorial';
    const n = facts?.length ?? 0;
    const right = framed ? width * 0.32 + 23 * u : width * 0.34 + 14 * u;
    return (
      <View style={{ ...frame, backgroundColor: s.bg }}>
        {photo(source, framed ? { right: 9 * u, top: 9 * u, bottom: 9 * u, width: '32%', borderRadius: inner } : { right: 0, top: 0, bottom: 0, width: '34%' })}
        <View style={{ position: 'absolute', left: 16 * u, top: 15 * u, bottom: 14 * u, right, justifyContent: 'space-between' }}>
          <View style={{ flexShrink: 1 }}>
            <Text style={label(6, s.accent)} numberOfLines={1}>
              {eyebrow}
            </Text>
            <Text style={{ ...display(15, s.ink), marginTop: 3 * u }} numberOfLines={cap(2)}>
              {title}
            </Text>
            <Text style={{ ...text(7.5, s.muted, 1.5), marginTop: 5 * u }} numberOfLines={n > 2 ? 4 : n ? 6 : 8}>
              {body}
            </Text>
          </View>
          {n ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 4 * u }}>
              {facts!.map((f, i) => (
                <View key={i} style={{ width: '50%', paddingRight: 6 * u }}>
                  <Text style={display(10, s.ink)} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                    {f.value}
                  </Text>
                  <Text style={{ ...label(5, s.muted), marginTop: 1 * u }} numberOfLines={1}>
                    {f.label}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  if (kind === 'closing') {
    // The Thank you page: a big thank-you, Claude's next-step line, then "Get in touch" with the
    // sender's name, company, email, phone and website.
    const onBold = template === 'bold';
    const fg = onBold ? p.onAccent : WHITE;
    const items = sender ? contactItems(sender) : [];
    return (
      <View style={{ ...frame, backgroundColor: '#000' }}>
        <Image source={source} style={fill} contentFit="cover" transition={150} accessible={false} />
        <View style={{ ...fill, backgroundColor: onBold ? withAlpha(p.accent, 0.9) : shade(p, 0.76) }} />
        <View style={{ ...fill, paddingHorizontal: 24 * u, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={label(5.5, withAlpha(fg, 0.78))} numberOfLines={1}>
            {[eyebrow, kicker].filter(Boolean).join(' · ')}
          </Text>
          <Text style={{ ...display(28, fg), textAlign: 'center', marginTop: 3 * u }} numberOfLines={cap(2)}>
            {title}
          </Text>
          {caption ? (
            <Text style={{ ...text(8, withAlpha(fg, 0.88)), textAlign: 'center', marginTop: 3 * u, maxWidth: '86%' }} numberOfLines={2}>
              {caption}
            </Text>
          ) : null}
          {sender ? (
            <View style={{ alignItems: 'center', alignSelf: 'stretch', marginTop: 10 * u }}>
              <View style={{ width: 18 * u, height: hair, backgroundColor: withAlpha(fg, 0.5) }} />
              <Text style={{ ...label(5.5, withAlpha(fg, 0.7)), marginTop: 7 * u }}>Get in touch</Text>
              <Text style={{ fontFamily: fonts.semibold, fontSize: 9 * t, color: fg, marginTop: 3 * u }} numberOfLines={1}>
                {sender.company ? `${sender.name} · ${sender.company}` : sender.name}
              </Text>
              <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 14 * u, marginTop: 6 * u, maxWidth: '100%' }}>
                {items.map((it) => (
                  <View key={it.label} style={{ alignItems: 'center', flexShrink: 1 }}>
                    <Text style={label(4.8, withAlpha(fg, 0.62))} numberOfLines={1}>
                      {it.label}
                    </Text>
                    <Text style={{ ...text(7.5, fg), marginTop: 1 * u }} numberOfLines={1}>
                      {it.value}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  /* -------------------------------------------------------- photo slides */

  // With a caption, the framed layouts keep the title to one line so both fit under the photo.
  const shortLines = caption ? 1 : titleLines;

  if (template === 'editorial') {
    const imgH = h * 0.64;
    return (
      <View style={{ ...frame, backgroundColor: p.bg }}>
        {photo(source, { left: 9 * u, top: 9 * u, right: 9 * u, height: imgH, borderRadius: Math.max(6, radius - 5 * u) })}
        <View style={{ position: 'absolute', left: 15 * u, right: 44 * u, top: 9 * u + imgH + (caption ? 6 : 9) * u }}>
          <Text style={label(6.5, p.accent)} numberOfLines={1}>
            {eyebrow}
          </Text>
          <Text style={{ ...display(14, p.ink), marginTop: 2 * u }} numberOfLines={shortLines}>
            {title}
          </Text>
          {caption ? (
            <Text style={{ ...text(8, p.muted), marginTop: 1 * u }} numberOfLines={1}>
              {caption}
            </Text>
          ) : null}
        </View>
        {page ? <Text style={{ position: 'absolute', right: 15 * u, bottom: 11 * u, fontFamily: face.font, fontSize: 12 * u * face.scale, color: withAlpha(p.muted, 0.8) }}>{num}</Text> : null}
      </View>
    );
  }

  if (template === 'split') {
    return (
      <View style={{ ...frame, backgroundColor: p.bg }}>
        {photo(source, { right: 0, top: 0, bottom: 0, width: '56%' })}
        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '44%', padding: 14 * u, justifyContent: 'space-between' }}>
          <Text style={{ fontFamily: face.font, fontSize: 30 * t * face.scale, lineHeight: 32 * t * face.scale, color: p.accent, opacity: 0.3 }}>{num}</Text>
          <View>
            <View style={{ width: 16 * u, height: 3 * u, borderRadius: 2 * u, backgroundColor: p.accent }} />
            <Text style={{ ...label(6, p.muted), marginTop: 7 * u }} numberOfLines={1}>
              {eyebrow}
            </Text>
            <Text style={{ ...display(13, p.ink), marginTop: 2 * u }} numberOfLines={titleLines + 1}>
              {title}
            </Text>
            {caption ? (
              <Text style={{ ...text(8, p.muted), marginTop: 4 * u }} numberOfLines={3}>
                {caption}
              </Text>
            ) : null}
          </View>
        </View>
      </View>
    );
  }

  if (template === 'bold') {
    const imgH = h * 0.66;
    return (
      <View style={{ ...frame, backgroundColor: p.accent }}>
        {photo(source, { left: 0, top: 0, right: 0, height: imgH })}
        {pill}
        <View style={{ position: 'absolute', left: 14 * u, right: 14 * u, top: imgH, bottom: 0, justifyContent: 'center' }}>
          <Text style={label(6.5, withAlpha(p.onAccent, 0.8))} numberOfLines={1}>
            {eyebrow}
          </Text>
          <Text style={{ ...display(14, p.onAccent), marginTop: 1 * u }} numberOfLines={shortLines}>
            {title}
          </Text>
          {caption ? (
            <Text style={{ ...text(8, withAlpha(p.onAccent, 0.85)), marginTop: 1 * u }} numberOfLines={1}>
              {caption}
            </Text>
          ) : null}
        </View>
      </View>
    );
  }

  // classic
  return (
    <View style={{ ...frame, backgroundColor: '#000' }}>
      <Image source={source} style={fill} contentFit="cover" transition={150} accessible={false} />
      <LinearGradient colors={[shade(p, 0), shade(p, 0.78)]} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: h * 0.6 }} />
      {pill}
      <View style={{ position: 'absolute', left: 14 * u, right: 14 * u, bottom: 12 * u }}>
        <Text style={label(7, 'rgba(255,255,255,0.85)')} numberOfLines={1}>
          {eyebrow}
        </Text>
        <Text style={{ ...display(16, WHITE), marginTop: 2 * u }} numberOfLines={titleLines}>
          {title}
        </Text>
        {caption ? (
          <Text style={{ ...text(8.5, 'rgba(255,255,255,0.88)'), marginTop: 3 * u }} numberOfLines={2}>
            {caption}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
