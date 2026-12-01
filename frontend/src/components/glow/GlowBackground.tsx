import { BlurMask, Canvas, Circle as SkiaCircle } from '@shopify/react-native-skia';
import { memo, useId } from 'react';
import { Dimensions, StyleSheet, useWindowDimensions, View } from 'react-native';
import { type SharedValue, useDerivedValue } from 'react-native-reanimated';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

import { useLoop } from '@/hooks/useLoop';
import { duration } from '@/theme/motion';

import type { GlowBackgroundProps, GlowBlob, GlowFocus } from './types';

const TAU = Math.PI * 2;

type BlobProps = {
  blob: GlowBlob;
  index: number;
  w: number;
  h: number;
  t: SharedValue<number>;
  focus?: GlowFocus;
};

/** A single drifting, breathing light blob drawn with Skia on the UI thread. */
const Blob = memo(function Blob({ blob, index, w, h, t, focus }: BlobProps) {
  const amp = blob.drift ?? 24;
  const phase = (blob.phase ?? index * 0.27) * TAU;
  const baseX = blob.x * w;
  const baseY = blob.y * h;
  const baseR = blob.r * w;
  const follows = index === 0 && focus !== undefined;

  const cx = useDerivedValue(() => {
    const drift = baseX + amp * Math.sin(t.value * TAU + phase);
    if (!follows || !focus) return drift;
    return drift + (focus.x.value - drift) * 0.55 * focus.active.value;
  });
  const cy = useDerivedValue(() => {
    const drift = baseY + amp * 0.8 * Math.cos(t.value * TAU + phase * 1.3);
    if (!follows || !focus) return drift;
    return drift + (focus.y.value - drift) * 0.55 * focus.active.value;
  });
  const r = useDerivedValue(() => baseR * (1 + 0.06 * Math.sin(t.value * TAU * 2 + phase)));

  return (
    <SkiaCircle cx={cx} cy={cy} r={r} color={blob.color} opacity={blob.opacity ?? 1}>
      <BlurMask blur={Math.max(24, baseR * 0.38)} style="normal" />
    </SkiaCircle>
  );
});

/** The drifting version, drawn with Skia on the UI thread (the Welcome screen). */
function AnimatedGlow({ blobs, period, focus, w, h }: { blobs: readonly GlowBlob[]; period: number; focus?: GlowFocus; w: number; h: number }) {
  const t = useLoop(period);
  return (
    <Canvas key={`${w}x${h}`} style={{ position: 'absolute', left: 0, top: 0, width: w, height: h }}>
      {blobs.map((b, i) => (
        <Blob key={i} blob={b} index={i} w={w} h={h} t={t} focus={focus} />
      ))}
    </Canvas>
  );
}

/*
 * A blurred disc as a radial gradient: Skia's BlurMask is a Gaussian with sigma = blur, so the edge
 * fades like the normal curve, full at r - 2 sigma, half at r, gone at r + 2.5 sigma.
 */
const EDGE = [
  [-2, 1],
  [-1, 0.84],
  [0, 0.5],
  [1, 0.16],
  [2.5, 0],
] as const;

/**
 * The still glow as SVG pieces (gradients for <Defs>, and the discs), in screen coordinates. Shared
 * with FadeEdges on Android, which redraws the same glow over a list's edges.
 */
export function glowElements(blobs: readonly GlowBlob[], w: number, h: number, id: string) {
  const parts = blobs.map((b, i) => {
    const r = b.r * w;
    const sigma = Math.max(24, r * 0.38);
    const outer = r + 2.5 * sigma;
    const op = b.opacity ?? 1;
    return {
      def: (
        <RadialGradient key={`${id}g${i}`} id={`${id}g${i}`} cx={b.x * w} cy={b.y * h} r={outer} gradientUnits="userSpaceOnUse">
          {EDGE.map(([at, alpha]) => (
            <Stop key={at} offset={Math.max(0, (r + at * sigma) / outer)} stopColor={b.color} stopOpacity={op * alpha} />
          ))}
        </RadialGradient>
      ),
      shape: <Circle key={`${id}c${i}`} cx={b.x * w} cy={b.y * h} r={outer} fill={`url(#${id}g${i})`} />,
    };
  });
  return { defs: parts.map((p) => p.def), shapes: parts.map((p) => p.shape) };
}

/** The glow's drawing size: the whole window (screens are full-window). */
export function useGlowSize() {
  // Measuring with onLayout could catch a mid-transition size on Android and leave the glow ending
  // in a hard line. Android edge-to-edge draws under the navigation bar, which the window height leaves out.
  const win = useWindowDimensions();
  return { w: win.width, h: Math.max(win.height, Dimensions.get('screen').height) };
}

/**
 * The still version, drawn as SVG radial gradients. SVG draws as part of the screen, so the glow
 * stays put while Android slides the screen away; a Skia canvas has its own drawing surface, which
 * Android drops when a screen starts to leave, showing black for a moment on every Back.
 */
function StaticGlow({ blobs, w, h }: { blobs: readonly GlowBlob[]; w: number; h: number }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const { defs, shapes } = glowElements(blobs, w, h, id);
  return (
    <Svg width={w} height={h} style={{ position: 'absolute', left: 0, top: 0 }}>
      <Defs>{defs}</Defs>
      {shapes}
    </Svg>
  );
}

/**
 * Aurora: soft brand-blue blobs. Still by default (SVG); `animated` makes them drift and breathe
 * (Skia, the Welcome screen). Purely decorative (pointerEvents none). Freezes when Reduce motion is on.
 */
export function GlowBackground({ blobs, period = duration.drift, focus, animated = false }: GlowBackgroundProps) {
  const { w, h } = useGlowSize();

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {animated ? <AnimatedGlow blobs={blobs} period={period} focus={focus} w={w} h={h} /> : <StaticGlow blobs={blobs} w={w} h={h} />}
    </View>
  );
}
