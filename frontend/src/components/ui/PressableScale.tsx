import { type ReactNode, useState } from 'react';
import { Pressable, type StyleProp, View, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptic } from '@/hooks/haptics';

type Feedback = keyof typeof haptic | 'none';

export type PressableScaleProps = {
  children: ReactNode;
  onPress?: () => void;
  /** Scale while held (0.97 default). */
  scaleTo?: number;
  feedback?: Feedback;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: 'button' | 'link' | 'tab' | 'radio' | 'checkbox' | 'switch';
  accessibilityState?: { selected?: boolean; checked?: boolean; disabled?: boolean };
  /** Classes for the visible surface (background, radius, padding). */
  className?: string;
  style?: StyleProp<ViewStyle>;
  /** Classes / style for the outer touch area (flex sizing in rows). */
  containerClassName?: string;
  containerStyle?: StyleProp<ViewStyle>;
  hitSlop?: number;
};

/**
 * Press micro-interaction with haptics: the surface eases down while held.
 * The scale is a CSS transition (Reanimated), run on the UI thread. Screens hold dozens of these, and
 * a shared value plus an animated style for each one cost real time when a screen opens (Profile took
 * over 50% longer to appear); a transition costs next to nothing until it is pressed. The surface is a
 * plain View so NativeWind classes always apply.
 */
export function PressableScale({
  children,
  onPress,
  scaleTo = 0.97,
  feedback = 'tap',
  disabled = false,
  accessibilityLabel,
  accessibilityRole = 'button',
  accessibilityState,
  className,
  style,
  containerClassName,
  containerStyle,
  hitSlop = 6,
}: PressableScaleProps) {
  const [down, setDown] = useState(false);

  return (
    <Pressable
      className={containerClassName}
      style={containerStyle}
      disabled={disabled}
      hitSlop={hitSlop}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, ...accessibilityState }}
      onPressIn={() => setDown(true)}
      onPressOut={() => setDown(false)}
      onPress={() => {
        if (feedback !== 'none') haptic[feedback]();
        onPress?.();
      }}
    >
      <Animated.View style={{ transform: [{ scale: down ? scaleTo : 1 }], transitionProperty: 'transform', transitionDuration: 160, transitionTimingFunction: 'ease-out' }}>
        <View className={className} style={[disabled ? { opacity: 0.5 } : null, style]}>
          {children}
        </View>
      </Animated.View>
    </Pressable>
  );
}
