import { Download, Ellipsis, FileSliders, LayoutTemplate, type LucideIcon, Pencil, Share2 } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, FadeOut, ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, shadow } from '@/theme/tokens';

import { IconButton } from './ui/Button';

type Props = {
  /** Builds and shares the PDF; call `ready()` once the file exists so the menu can close. */
  onDownload: (ready: () => void) => Promise<void> | void;
  /** Downloads the deck as an editable PowerPoint file; call `ready()` once it's saved. */
  onPowerPoint?: (ready: () => void) => Promise<void> | void;
  onShare: () => void;
  /** Opens the deck editor (every slide's words, photos and layout, the design). */
  onEdit?: () => void;
  /** Opens the template picker for this deck. */
  onTemplate?: () => void;
  /** Translucent button, for use over photos. */
  glass?: boolean;
};

function Row({ icon: Icon, label, hint, onPress, busy, disabled }: { icon: LucideIcon; label: string; hint: string; onPress: () => void; busy?: boolean; disabled?: boolean }) {
  // Static styles only: on Android, NativeWind drops a Pressable style *function*.
  return (
    <Pressable onPress={onPress} disabled={busy || disabled} accessibilityRole="menuitem" accessibilityLabel={label} android_ripple={{ color: colors.sky }} style={{ borderRadius: 16, overflow: 'hidden' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 9, minHeight: 58 }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.sky }}>
          {busy ? <ActivityIndicator size="small" color={colors.brand} /> : <Icon size={18} color={colors.brand} strokeWidth={2} />}
        </View>
        <View style={{ flex: 1 }}>
          <Text className="font-jk-semibold text-[15px] text-ink" numberOfLines={1}>
            {label}
          </Text>
          <Text className="font-jk text-[12px] text-muted" style={{ marginTop: 1 }}>
            {hint}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

/** The ••• button: a small menu anchored top-right with Edit deck, Change template, Download PDF, Download PowerPoint and Share. */
export function DeckMenu({ onDownload, onPowerPoint, onShare, onEdit, onTemplate, glass }: Props) {
  const insets = useSafeAreaInsets();
  const { width: screenW } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState<'pdf' | 'pptx' | null>(null);
  const busy = working !== null;

  const run = async (which: 'pdf' | 'pptx', make: (ready: () => void) => Promise<void> | void) => {
    setWorking(which);
    const close = () => {
      setWorking(null);
      setOpen(false);
    };
    try {
      await make(close);
    } finally {
      close();
    }
  };

  return (
    <>
      <IconButton icon={Ellipsis} label="More options" glass={glass} onPress={() => setOpen(true)} />
      <Modal visible={open} transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => {
          if (!busy) setOpen(false);
        }}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => {
          if (!busy) setOpen(false);
        }} accessibilityLabel="Close menu" />
        <Animated.View
          entering={FadeIn.duration(140).reduceMotion(ReduceMotion.System)}
          exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.System)}
          style={{ position: 'absolute', right: 16, top: insets.top + 62 }}
        >
          <View style={{ width: Math.min(288, screenW - 32), borderRadius: 22, backgroundColor: colors.card, padding: 6, boxShadow: shadow.lift }} accessibilityRole="menu">
            {onEdit && (
              <Row
                icon={Pencil}
                label="Edit deck"
                hint="Change any slide, photo, colour or font"
                busy={false}
                onPress={() => {
                  setOpen(false);
                  onEdit();
                }}
              />
            )}
            {onTemplate && (
              <Row
                icon={LayoutTemplate}
                label="Change template"
                hint="Pick a different look for every slide"
                busy={false}
                onPress={() => {
                  setOpen(false);
                  onTemplate();
                }}
              />
            )}
            <Row icon={Download} label={working === 'pdf' ? 'Preparing PDF…' : 'Download PDF'} hint="Save the deck to your phone" onPress={() => void run('pdf', onDownload)} busy={working === 'pdf'} disabled={busy} />
            {onPowerPoint && (
              <Row
                icon={FileSliders}
                label={working === 'pptx' ? 'Preparing PowerPoint…' : 'Download PowerPoint'}
                hint="Edit it in PowerPoint or Google Slides"
                onPress={() => void run('pptx', onPowerPoint)}
                busy={working === 'pptx'}
                disabled={busy}
              />
            )}
            <Row
              icon={Share2}
              label="Share"
              hint="Send the link to the client"
              busy={false}
              onPress={() => {
                setOpen(false);
                onShare();
              }}
            />
          </View>
        </Animated.View>
      </Modal>
    </>
  );
}
