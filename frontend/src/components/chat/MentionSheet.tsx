import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Check } from 'lucide-react-native';
import { ScrollView, Text, View } from 'react-native';
import Animated, { FadeOut, ReduceMotion } from 'react-native-reanimated';

import { type Client, thumb } from '@/data/clients';
import { enter } from '@/theme/motion';
import { colors, shadow } from '@/theme/tokens';

import { PressableScale } from '../ui/PressableScale';

export const MENTION_ROW_H = 66;

type Props = {
  /** Clients matching what's typed after @, tagged ones included (they show ticked). */
  matches: readonly Client[];
  /** Clients already tagged. */
  taggedIds: readonly string[];
  /** Tap a row: tags the client, or untags it if it's already ticked. The sheet stays open. */
  onToggle: (c: Client) => void;
  /** Closes the sheet and keeps the clients ticked. */
  onDone: () => void;
  /** Most clients one message can tag. */
  max: number;
  /** The list scrolls past this height (smaller while the keyboard is up). */
  maxListHeight: number;
};

/** The @ picker: a white sheet above the composer, filtered as you type. Tick as many clients as you like (up to `max`); each gets its own deck. */
export function MentionSheet({ matches, taggedIds, onToggle, onDone, max, maxListHeight }: Props) {
  const count = taggedIds.length;
  const full = count >= max;
  return (
    <Animated.View entering={enter.fade()} exiting={FadeOut.duration(150).reduceMotion(ReduceMotion.System)} accessibilityLabel="Tag clients">
      <View className="rounded-[28px] bg-card px-3 pb-3 pt-4" style={{ boxShadow: shadow.lift }}>
        <View className="flex-row items-baseline justify-between px-2 pb-3">
          <Text className="font-jk-semibold text-[12px] uppercase tracking-[1.2px] text-muted">Tag clients</Text>
          <Text className="font-jk text-[12px] text-muted">{full ? `${max} picked · the most at once` : count ? `${count} picked · tap to add more` : 'Pick one or more'}</Text>
        </View>
        {matches.length === 0 ? (
          <Text className="px-2 pb-2 font-jk text-[14px] text-muted">No client matches that name.</Text>
        ) : (
          <ScrollView style={{ maxHeight: maxListHeight }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={matches.length * MENTION_ROW_H > maxListHeight} nestedScrollEnabled>
            {matches.map((c) => {
              const on = taggedIds.includes(c.id);
              const locked = full && !on;
              return (
                <PressableScale
                  key={c.id}
                  onPress={() => onToggle(c)}
                  disabled={locked}
                  feedback="select"
                  scaleTo={0.98}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on, disabled: locked }}
                  accessibilityLabel={on ? `Untag ${c.name}` : `Tag ${c.name}`}
                  containerStyle={{ marginBottom: 2 }}
                >
                  {on ? (
                    <LinearGradient
                      colors={['#1F37FF', '#4A5EFF']}
                      start={{ x: 0, y: 0.3 }}
                      end={{ x: 1, y: 0.7 }}
                      style={{ height: MENTION_ROW_H - 2, borderRadius: 20, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}
                    >
                      <Image source={thumb(c.cover)} style={{ width: 44, height: 44, borderRadius: 12 }} contentFit="cover" accessible={false} />
                      <View className="flex-1">
                        <Text className="font-jk-semibold text-[15px] text-white" numberOfLines={1}>
                          {c.name}
                        </Text>
                        <Text className="font-jk text-[12px] text-white/75" numberOfLines={1}>
                          {c.meta} · {c.photos} photos
                        </Text>
                      </View>
                      <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white }}>
                        <Check size={14} color={colors.brandDeep} strokeWidth={3} />
                      </View>
                    </LinearGradient>
                  ) : (
                    <View style={{ height: MENTION_ROW_H - 2, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: locked ? 0.4 : 1 }}>
                      <Image source={thumb(c.cover)} style={{ width: 44, height: 44, borderRadius: 12 }} contentFit="cover" accessible={false} />
                      <View className="flex-1">
                        <Text className="font-jk-semibold text-[15px] text-ink" numberOfLines={1}>
                          {c.name}
                        </Text>
                        <Text className="font-jk text-[12px] text-muted" numberOfLines={1}>
                          {c.meta} · {c.photos} photos
                        </Text>
                      </View>
                      <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: colors.edge }} />
                    </View>
                  )}
                </PressableScale>
              );
            })}
          </ScrollView>
        )}
        {count > 0 && (
          <PressableScale
            onPress={onDone}
            feedback="press"
            accessibilityLabel={`Done, ${count} ${count === 1 ? 'client' : 'clients'} tagged`}
            containerStyle={{ marginTop: 8 }}
            style={{ height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.brand, boxShadow: shadow.brand }}
          >
            <Text className="font-jk-semibold text-[15px] text-white">
              Done · {count} {count === 1 ? 'client' : 'clients'}
            </Text>
          </PressableScale>
        )}
      </View>
    </Animated.View>
  );
}
