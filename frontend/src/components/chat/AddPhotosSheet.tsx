import { Image } from 'expo-image';
import { Check } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { type Asset, thumb } from '@/data/clients';
import { haptic } from '@/hooks/haptics';
import { colors, shadow } from '@/theme/tokens';

import { PillButton } from '../ui/Button';

type Props = {
  /** The client's photos that aren't in the deck yet; the sheet is closed while null. */
  photos: readonly Asset[] | null;
  clientName: string;
  onAdd: (photos: Asset[]) => void;
  onClose: () => void;
};

const COLS = 3;
const GAP = 8;

/** Bottom sheet for adding more of the client's photos to a deck before it's built. */
export function AddPhotosSheet({ photos, clientName, onAdd, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [picked, setPicked] = useState<readonly Asset[]>([]);
  const tile = Math.floor((width - 32 - GAP * (COLS - 1)) / COLS);

  const close = () => {
    setPicked([]);
    onClose();
  };
  const toggle = (a: Asset) => {
    haptic.select();
    setPicked((p) => (p.includes(a) ? p.filter((x) => x !== a) : [...p, a]));
  };
  const add = () => {
    if (!picked.length) return;
    onAdd([...picked]);
    close();
  };

  return (
    <Modal visible={!!photos} transparent animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(18,21,42,0.35)' }]} onPress={close} accessibilityRole="button" accessibilityLabel="Close" />
      <View
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: height * 0.8, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: colors.canvas, boxShadow: shadow.lift, paddingBottom: insets.bottom + 16 }}
        accessibilityViewIsModal
      >
        <View className="items-center pb-1 pt-2.5">
          <View className="h-[5px] w-11 rounded-full bg-[#D5D9E6]" />
        </View>
        <View className="px-6 pb-4 pt-2">
          <Text className="font-jk-semibold text-[22px] tracking-[-0.4px] text-ink" accessibilityRole="header">
            Add photos
          </Text>
          <Text className="mt-1 font-jk text-[14px] text-muted">
            {clientName}’s other photos. Tap the ones to add.
          </Text>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, flexDirection: 'row', flexWrap: 'wrap', gap: GAP }} showsVerticalScrollIndicator={false}>
          {(photos ?? []).map((a, i) => {
            const order = picked.indexOf(a);
            const on = order >= 0;
            return (
              <Pressable
                key={a.id}
                onPress={() => toggle(a)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`Photo ${i + 1}${a.caption ? `: ${a.caption}` : ''}`}
              >
                <View style={{ width: tile, height: tile, borderRadius: 14, overflow: 'hidden', borderWidth: on ? 3 : 0, borderColor: colors.brand }}>
                  <Image source={thumb(a)} style={{ width: '100%', height: '100%' }} contentFit="cover" accessible={false} />
                  <View
                    style={{
                      position: 'absolute',
                      right: 6,
                      top: 6,
                      width: 24,
                      height: 24,
                      borderRadius: 12,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: on ? colors.brand : 'rgba(255,255,255,0.85)',
                      borderWidth: on ? 0 : 1.5,
                      borderColor: 'rgba(18,21,42,0.25)',
                    }}
                  >
                    {on ? <Text className="font-jk-bold text-[12px] text-white">{order + 1}</Text> : null}
                  </View>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
        <View className="mx-4 mt-4">
          <PillButton
            label={picked.length ? `Add ${picked.length} ${picked.length === 1 ? 'photo' : 'photos'}` : 'Choose photos to add'}
            onPress={add}
            disabled={!picked.length}
            leading={picked.length ? <Check size={20} color={colors.white} strokeWidth={2.4} /> : undefined}
          />
        </View>
      </View>
    </Modal>
  );
}
