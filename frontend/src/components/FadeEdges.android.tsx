import { useNavigation } from 'expo-router';
import { type ComponentRef, useCallback, useEffect, useId, useRef, useState } from 'react';
import { View } from 'react-native';
import Svg, { Defs, G, LinearGradient, Mask, Rect, Stop } from 'react-native-svg';

import { colors } from '@/theme/tokens';

import type { FadeEdgesProps } from './FadeEdges';
import { glowElements, useGlowSize } from './glow/GlowBackground';

type Box = { x: number; y: number; w: number; h: number };

/**
 * Android version of FadeEdges. iOS masks the list (MaskedView), but on Android a masked view's
 * see-through parts turn black while its screen slides away on Back. So here the content is left
 * as it is and the screen's own background (`backdrop`: its colour and glow, drawn exactly where the
 * screen draws it) is laid over each edge, fading from solid at the edge to clear: it looks the same
 * as the mask, and nothing in it can turn black.
 */
export function FadeEdges({ start = 20, end = 24, startInset = 0, endInset = 0, horizontal, style, backdrop = { color: colors.canvas }, children }: FadeEdgesProps) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [box, setBox] = useState<Box | null>(null);
  const glow = useGlowSize();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const navigation = useNavigation();

  // Where the list sits on screen, to line the edges up with the screen's glow. Measured again when
  // the screen has finished sliding in (mid-slide the position is off by the slide).
  const measure = useCallback(() => {
    ref.current?.measureInWindow((x: number, y: number, w: number, h: number) => {
      if (!w || !h) return;
      setBox((b) => (b && b.x === x && b.y === y && b.w === w && b.h === h ? b : { x, y, w, h }));
    });
  }, []);
  useEffect(() => {
    const off = navigation.addListener('transitionEnd' as never, measure);
    const timer = setTimeout(measure, 500);
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [navigation, measure]);

  const band = (which: 'start' | 'end') => {
    const solid = which === 'start' ? startInset : endInset;
    const size = solid + (which === 'start' ? start : end);
    if (!box || size <= 0) return null;
    const bw = horizontal ? size : box.w;
    const bh = horizontal ? box.h : size;
    // The band's place inside the list, and the gradient running from its outer edge inwards.
    const bx = horizontal && which === 'end' ? box.w - size : 0;
    const by = !horizontal && which === 'end' ? box.h - size : 0;
    const dir = horizontal ? (which === 'start' ? [0, 0, 1, 0] : [1, 0, 0, 0]) : which === 'start' ? [0, 0, 0, 1] : [0, 1, 0, 0];
    const id = `${uid}${which}`;
    const { defs, shapes } = glowElements(backdrop.blobs ?? [], glow.w, glow.h, `${id}g`);
    return (
      <View pointerEvents="none" style={{ position: 'absolute', left: bx, top: by, width: bw, height: bh }}>
        <Svg width={bw} height={bh}>
          <Defs>
            <LinearGradient id={`${id}f`} x1={dir[0]} y1={dir[1]} x2={dir[2]} y2={dir[3]}>
              <Stop offset={0} stopColor="#FFFFFF" stopOpacity={1} />
              <Stop offset={solid / size} stopColor="#FFFFFF" stopOpacity={1} />
              <Stop offset={1} stopColor="#FFFFFF" stopOpacity={0} />
            </LinearGradient>
            <Mask id={`${id}m`} x={0} y={0} width={bw} height={bh} maskUnits="userSpaceOnUse">
              <Rect x={0} y={0} width={bw} height={bh} fill={`url(#${id}f)`} />
            </Mask>
            {defs}
          </Defs>
          <G mask={`url(#${id}m)`}>
            {/* The screen's background, shifted so it lines up with what's drawn behind the list. */}
            <G transform={`translate(${-(box.x + bx)}, ${-(box.y + by)})`}>
              <Rect x={0} y={0} width={glow.w} height={glow.h} fill={backdrop.color} />
              {shapes}
            </G>
          </G>
        </Svg>
      </View>
    );
  };

  // Horizontal rows (filter pills) run to the screen edges, so the screen edge already ends them
  // cleanly. They also sit inside scrolling pages, where a band measured once stops lining up with
  // the glow as soon as the page scrolls, and shows as a lighter patch. So they get no band.
  if (horizontal) return <View style={style}>{children}</View>;

  return (
    <View ref={ref} onLayout={() => requestAnimationFrame(measure)} collapsable={false} style={[{ flex: 1 }, style]}>
      {children}
      {band('start')}
      {band('end')}
    </View>
  );
}
