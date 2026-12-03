import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
} from 'react-native-reanimated';

import { spring } from '@/theme/motion';
import { colors, fonts } from '@/theme/tokens';

type Props = {
  lines: readonly string[];
  size?: number;
  lineHeight?: number;
  delay?: number;
  color?: string;
};

function Line({ text, index, size, lineHeight, trim, onHeight, delay, color }: LineProps) {
  const reduce = useReducedMotion();
  const p = useSharedValue(reduce ? 1 : 0);

  useEffect(() => {
    if (reduce) return;
    p.set(withDelay(delay + index * 120, withSpring(1, spring.settle)));
  }, [delay, index, p, reduce]);

  // No clipping mask: each line rises and fades in, so descenders (g, y, p) are never cut off.
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(p.value, [0, 0.5, 1], [0, 1, 1]),
    transform: [{ translateY: interpolate(p.value, [0, 1], [lineHeight * 0.35, 0]) }],
  }));

  // Pulled in by `trim` at the top and bottom: the lines overlap as siblings, never overhang a box.
  return (
    <View style={{ marginVertical: -trim }}>
      <Animated.View style={style} onLayout={(e) => onHeight(e.nativeEvent.layout.height)}>
        <Text accessible={false} style={{ fontFamily: fonts.semibold, fontSize: size, letterSpacing: -size * 0.038, color, includeFontPadding: false }}>
          {text}
        </Text>
      </Animated.View>
    </View>
  );
}

type LineProps = {
  text: string;
  index: number;
  size: number;
  lineHeight: number;
  /** How much of the text's natural height to give back above and below, to sit `lineHeight` apart. */
  trim: number;
  onHeight: (height: number) => void;
  delay: number;
  color: string;
};

/**
 * Big headline whose lines rise and fade in, one after another, set tighter than the font's own
 * line height. Android cuts off descenders (the "g" in "Tag.") both at a text's lineHeight and at
 * the edge of any box they hang out of. So each line keeps the text's natural height and is pulled
 * in by half the difference at the top and bottom, which puts the letters exactly where a tight
 * lineHeight would. The headline's own padding holds what the first and last lines give back, so
 * nothing hangs out of it either.
 */
export function KineticHeadline({ lines, size = 68, lineHeight = 70, delay = 250, color = colors.ink }: Props) {
  const [natural, setNatural] = useState(Math.round(size * 1.27));
  const trim = Math.max(0, (natural - lineHeight) / 2);
  return (
    <View
      accessible
      focusable={false}
      accessibilityRole="header"
      accessibilityLabel={lines.join(' ')}
      style={{ paddingVertical: trim, marginVertical: -trim }}
    >
      {lines.map((l, i) => (
        <Line
          key={l + i}
          text={l}
          index={i}
          size={size}
          lineHeight={lineHeight}
          trim={trim}
          onHeight={(h) => setNatural((n) => (Math.abs(n - h) < 0.5 ? n : h))}
          delay={delay}
          color={color}
        />
      ))}
    </View>
  );
}
