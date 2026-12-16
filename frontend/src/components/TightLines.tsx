import { useState } from 'react';
import { type StyleProp, Text, type TextStyle, View } from 'react-native';

/**
 * Lines of big text set tighter than the font's own line height, without cutting off descenders.
 * Android cuts off the bottom of a "g" or "y" both at a text's lineHeight and at the edge of any
 * box it hangs out of. So each line keeps the text's natural height and is pulled in by half the
 * difference at the top and bottom (`trim`), which puts the letters exactly where a tight lineHeight
 * would. The outer box is padded by `trim` (and pulled back by a negative margin), so it holds what
 * the first and last lines give back and nothing hangs out of it either.
 */
export function useTightLines(size: number, lineHeight: number) {
  const [natural, setNatural] = useState(Math.round(size * 1.27));
  const trim = Math.max(0, (natural - lineHeight) / 2);
  return {
    trim,
    /** Pass a line's measured (natural) height. */
    onHeight: (h: number) => setNatural((n) => (Math.abs(n - h) < 0.5 ? n : h)),
    /** Style for the box holding all the lines. */
    outer: { paddingVertical: trim, marginVertical: -trim },
    /** Style for the box around each line. */
    line: { marginVertical: -trim },
  };
}

type Props = {
  lines: readonly string[];
  size: number;
  lineHeight: number;
  /** Font, colour, letter spacing: anything but size and line height. */
  style?: StyleProp<TextStyle>;
};

/** A static headline in tightly set lines; read as one header by screen readers. */
export function TightLines({ lines, size, lineHeight, style }: Props) {
  const tight = useTightLines(size, lineHeight);
  return (
    <View accessible focusable={false} accessibilityRole="header" accessibilityLabel={lines.join(' ')} style={tight.outer}>
      {lines.map((l, i) => (
        <View key={l + i} style={tight.line}>
          <Text accessible={false} onLayout={(e) => tight.onHeight(e.nativeEvent.layout.height)} style={[style, { fontSize: size, includeFontPadding: false }]}>
            {l}
          </Text>
        </View>
      ))}
    </View>
  );
}
