import { Image } from 'expo-image';
import { router, usePreventRemove } from 'expo-router';
import { ArrowDown, ArrowUp, ChevronDown, Copy, ImagePlus, type LucideIcon, Plus, RotateCcw, Trash2, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SubmitButton } from '@/components/auth/Form';
import { Chip } from '@/components/chat/Chip';
import { DeckGone } from '@/components/DeckGone';
import { PageShell } from '@/components/PageShell';
import { SlideView } from '@/components/SlideView';
import { IconButton } from '@/components/ui/Button';
import { errorMessage } from '@/api/client';
import { updateDeck } from '@/data/app';
import { useBrand } from '@/data/brand';
import { type Asset, type DeckSlide, thumb } from '@/data/clients';
import { BRAND_DESIGN, type DeckDesign, layoutOf, PALETTE_CHOICES, type SlideLayout, TYPEFACE_CHOICES } from '@/data/deckDesign';
import { resetDeck, saveDeck, useDeckSlides, useDeckSlidesLoaded } from '@/data/deckEdits';
import { type TemplateId, useTemplates } from '@/data/templates';
import { haptic } from '@/hooks/haptics';
import { useDeckRoute } from '@/hooks/useDeckRoute';
import { confirmAction, showError } from '@/lib/confirm';
import { colors, fonts, shadow } from '@/theme/tokens';

const MIN_SLIDES = 3;
const MAX_SLIDES = 40;
/** Same limits as the API (backend/src/domain/catalog.ts). */
const DECK_TITLE_MAX = 60;
const TITLE_MAX = 80;
const CAPTION_MAX = 140;
const BODY_MAX = 320;
const FACTS_MAX = 4;
const FACT_LABEL_MAX = 24;
const FACT_VALUE_MAX = 20;

const LAYOUTS: { id: Exclude<SlideLayout, 'cover'>; label: string }[] = [
  { id: 'photo', label: 'Photo' },
  { id: 'feature', label: 'Photo + text' },
  { id: 'pair', label: 'Two photos' },
  { id: 'text', label: 'Text page' },
  { id: 'closing', label: 'Thank you' },
];
const LAYOUT_NAMES: Record<SlideLayout, string> = { cover: 'Cover', photo: 'Photo', feature: 'Photo + text', pair: 'Two photos', text: 'Text page', closing: 'Thank you' };

/** A slide being edited, with a stable id so inputs keep focus while typing and reordering. */
type Item = DeckSlide & { uid: number };
type Draft = { slides: Item[]; template: TemplateId; design: DeckDesign };
/** Which photo the picker is choosing. */
type Picking = { kind: 'photo' | 'photo2'; uid: number } | { kind: 'add' } | null;

const sameDesign = (a: DeckDesign, b: DeckDesign) => a.palette === b.palette && a.type === b.type;
const clean = (s: string | undefined) => s?.replace(/\s+/g, ' ').trim() || undefined;
const oneLine = (t: string) => t.replace(/\s*\n\s*/g, ' ');
const sentence = (t: string | null | undefined) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : '');

function SmallButton({ icon: Icon, label, onPress, disabled, tint = colors.brand }: { icon: LucideIcon; label: string; onPress: () => void; disabled?: boolean; tint?: string }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} hitSlop={4} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }}>
      <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.sky, opacity: disabled ? 0.35 : 1 }}>
        <Icon size={17} color={tint} strokeWidth={2.2} />
      </View>
    </Pressable>
  );
}

const inputStyle = [
  { fontFamily: fonts.regular, fontSize: 14, lineHeight: 19, color: colors.ink, paddingVertical: 9, paddingHorizontal: 11, borderRadius: 12, backgroundColor: colors.canvas },
  { outlineStyle: 'none' } as object,
];

/** A labelled text box with a character count near the limit. */
function Field({ label, value, onChange, max, placeholder, multiline, lines = 1 }: { label: string; value: string; onChange: (t: string) => void; max: number; placeholder?: string; multiline?: boolean; lines?: number }) {
  const left = max - value.length;
  return (
    <View style={{ gap: 5 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2 }}>
        <Text className="font-jk-semibold text-[12px] text-ink-soft">{label}</Text>
        {left <= 20 ? <Text className="font-jk text-[11px] text-muted">{left} left</Text> : null}
      </View>
      <TextInput
        value={value}
        onChangeText={(t) => onChange((multiline ? t : oneLine(t)).slice(0, max))}
        placeholder={placeholder}
        placeholderTextColor={colors.placeholder}
        accessibilityLabel={label}
        maxLength={max}
        // Long text wraps instead of scrolling out of view; single-line fields close the keyboard on Enter.
        multiline
        submitBehavior={multiline ? 'newline' : 'blurAndSubmit'}
        returnKeyType={multiline ? 'default' : 'done'}
        textAlignVertical="top"
        style={[...inputStyle, multiline ? { minHeight: 19 * lines + 18 } : null]}
      />
    </View>
  );
}

function SectionTitle({ children }: { children: string }) {
  return <Text className="mb-2 mt-1 px-1 font-jk-semibold text-[12px] uppercase tracking-[1.2px] text-muted">{children}</Text>;
}

/** Chooses one photo from the client's Drive folder. */
function PhotoSheet({ open, title, photos, current, onPick, onClose }: { open: boolean; title: string; photos: readonly Asset[]; current?: string; onPick: (a: Asset) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const tile = Math.floor((width - 20 - 28 - 16) / 3);
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(18,21,42,0.38)' }]} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <View style={{ flex: 1 }} pointerEvents="box-none" />
      <View style={{ maxHeight: height * 0.78, marginHorizontal: 10, marginBottom: insets.bottom + 10, borderRadius: 28, backgroundColor: colors.canvas, paddingTop: 14, boxShadow: shadow.sheet }} accessibilityViewIsModal>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingBottom: 10 }}>
          <Text className="font-jk-semibold text-[17px] text-ink" accessibilityRole="header">
            {title}
          </Text>
          <IconButton icon={X} label="Close" tint={colors.inkSoft} onPress={onClose} />
        </View>
        {photos.length === 0 ? (
          <Text className="px-5 pb-6 font-jk text-[14px] text-muted">No photos in this client’s Drive folder yet.</Text>
        ) : (
          <ScrollView contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 14, paddingBottom: 18 }}>
            {photos.map((a, i) => {
              const on = a.id === current;
              return (
                <Pressable key={a.id} onPress={() => onPick(a)} accessibilityRole="button" accessibilityLabel={`Photo ${i + 1}${a.subject ? `, ${a.subject}` : ''}`} accessibilityState={{ selected: on }}>
                  <View style={{ width: tile, height: tile, borderRadius: 14, overflow: 'hidden', borderWidth: on ? 3 : 0, borderColor: colors.brand }}>
                    <Image source={thumb(a)} style={{ width: '100%', height: '100%' }} contentFit="cover" accessible={false} />
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

/**
 * Edit deck — everything in the deck: its template, colours and title font; every slide's layout,
 * photo(s), title, caption, paragraph and facts; adding, copying, reordering and removing slides.
 * The cover's title is the deck's name. Nothing changes until Save; then Ready, Preview, the PDF,
 * the PowerPoint file and the client's link all follow.
 */
export default function EditDeck() {
  const { deck, client } = useDeckRoute();
  const current = useDeckSlides(deck);
  const loaded = useDeckSlidesLoaded(deck);
  const brand = useBrand();
  const { list: templateList } = useTemplates();
  const { width } = useWindowDimensions();
  // null = not edited yet: show the deck as saved (its slides may still be loading).
  const [edits, setEdits] = useState<Draft | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [picking, setPicking] = useState<Picking>(null);
  const [saving, setSaving] = useState(false);
  const nextUid = useRef(1000);

  const savedDesign = deck?.design ?? BRAND_DESIGN;
  const draft: Draft = edits ?? { slides: current.map((s, i) => ({ ...s, uid: i })), template: deck?.template ?? 'classic', design: savedDesign };
  const dirty = edits !== null;

  // Leaving with unsaved edits (Back button, gesture or Android back) asks first.
  const [leaving, setLeaving] = useState(false);
  const allowLeave = usePreventRemove(dirty && !leaving, ({ repeat }) => {
    confirmAction('Discard your changes?', 'Your edits to this deck haven’t been saved.', 'Discard', () => {
      setLeaving(true);
      repeat();
    });
  });

  if (!deck || !client) return <DeckGone title="Edit deck" />;

  const gallery = client.gallery;
  const b = brand.on ? { name: brand.name, accent: brand.accent } : null;
  const cardW = width - 32 - 20;
  const slides = draft.slides;

  const change = (patch: Partial<Draft>) => setEdits({ ...draft, ...patch });
  const setSlides = (next: Item[]) => change({ slides: next });
  const patchSlide = (uid: number, patch: Partial<DeckSlide>) => setSlides(slides.map((s) => (s.uid === uid ? { ...s, ...patch } : s)));

  const move = (i: number, by: -1 | 1) => {
    const j = i + by;
    if (j < 0 || j >= slides.length) return;
    haptic.select();
    const next = [...slides];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setSlides(next);
  };
  const remove = (i: number) => {
    if (slides.length <= MIN_SLIDES) return;
    haptic.tap();
    setSlides(slides.filter((_, k) => k !== i));
  };
  const duplicate = (i: number) => {
    if (slides.length >= MAX_SLIDES) return;
    haptic.tap();
    const copy = { ...slides[i]!, ...(i === 0 ? { layout: 'photo' as const } : {}), uid: nextUid.current++ };
    const next = [...slides];
    next.splice(i + 1, 0, copy);
    setSlides(next);
    setOpen(copy.uid);
  };
  const setLayout = (s: Item, layout: Exclude<SlideLayout, 'cover'>) => {
    haptic.select();
    // Two photos needs a second one: start with the next photo in the folder (it can be changed).
    const second = layout === 'pair' && !s.source2 ? gallery.find((a) => a.id !== s.source.id) : undefined;
    patchSlide(s.uid, { layout, ...(second ? { source2: second } : {}) });
  };
  const setFact = (s: Item, k: number, patch: Partial<{ label: string; value: string }>) =>
    patchSlide(s.uid, { facts: (s.facts ?? []).map((f, j) => (j === k ? { ...f, ...patch } : f)) });

  const pickPhoto = (a: Asset) => {
    const p = picking;
    setPicking(null);
    if (!p) return;
    haptic.select();
    if (p.kind === 'add') {
      const item: Item = { source: a, title: sentence(a.subject) || 'New slide', caption: a.caption ?? undefined, layout: 'photo', uid: nextUid.current++ };
      // New slides go before the Thank you page.
      const end = slides.length > 1 && layoutOf(slides[slides.length - 1]!, slides.length - 1) === 'closing' ? slides.length - 1 : slides.length;
      const next = [...slides];
      next.splice(end, 0, item);
      setSlides(next);
      setOpen(item.uid);
      return;
    }
    patchSlide(p.uid, p.kind === 'photo' ? { source: a, missing: undefined } : { source2: a, missing: undefined });
  };

  const save = async () => {
    if (saving) return;
    const list = draft.slides.map(({ uid, ...s }, i) => {
      const facts = (s.facts ?? []).map((f) => ({ label: f.label.trim(), value: f.value.trim() })).filter((f) => f.label && f.value);
      return {
        ...s,
        title: clean(s.title) ?? (i === 0 ? deck.title : 'Untitled'),
        caption: clean(s.caption),
        body: s.body?.trim() || undefined,
        facts: facts.length ? facts : undefined,
        source2: s.layout === 'pair' ? s.source2 : undefined,
      };
    });
    const name = list[0]!.title.slice(0, DECK_TITLE_MAX);
    const patch = {
      ...(name !== deck.title ? { title: name } : {}),
      ...(draft.template !== deck.template ? { template: draft.template } : {}),
      ...(!sameDesign(draft.design, savedDesign) ? { design: draft.design } : {}),
    };
    setSaving(true);
    try {
      if (Object.keys(patch).length) await updateDeck(deck.id, patch);
      await saveDeck(deck.id, list);
      haptic.success();
      setLeaving(true);
      allowLeave();
      router.back();
    } catch (e) {
      showError('Couldn’t save the deck', errorMessage(e));
      haptic.warn();
    } finally {
      setSaving(false);
    }
  };

  // Goes back to the slides as the deck was built (its photos, words and slide count).
  const reset = () =>
    confirmAction('Reset the slides?', 'Every slide’s photos, words, layout and order go back to how the deck was built.', 'Reset', () => {
      resetDeck(deck.id)
        .then(() => {
          setEdits(null);
          setOpen(null);
          haptic.select();
        })
        .catch((e) => showError('Couldn’t reset the deck', errorMessage(e)));
    });

  const slideProps = (s: Item, i: number) => ({
    template: draft.template,
    design: draft.design,
    title: s.title || ' ',
    caption: s.caption,
    layout: s.layout,
    body: s.body,
    facts: s.facts,
    eyebrow: client.name,
    kicker: deck.type,
    sender: deck.sender,
    index: i,
    total: slides.length,
    brand: b,
  });

  const pickingSlide = picking && picking.kind !== 'add' ? slides.find((s) => s.uid === picking.uid) : undefined;
  const palette = PALETTE_CHOICES.find((p) => p.id === draft.design.palette);

  return (
    <PageShell
      title="Edit deck"
      right={<IconButton icon={RotateCcw} label="Reset the slides to as built" tint={colors.inkSoft} onPress={reset} />}
      footer={<SubmitButton label={dirty ? 'Save changes' : 'No changes'} loadingLabel="Saving…" loading={saving} disabled={!dirty || !loaded} onPress={save} />}
    >
      {/* ------------------------------------------------------------ look */}
      <SectionTitle>Look</SectionTitle>
      <View style={{ borderRadius: 22, backgroundColor: colors.card, boxShadow: shadow.soft, padding: 10, gap: 12 }}>
        {slides[0] ? (
          <SlideView {...slideProps(slides[0], 0)} source={slides[0].source} total={undefined} width={cardW} radius={12} />
        ) : (
          <View style={{ width: cardW, height: Math.round((cardW * 9) / 16), borderRadius: 12, backgroundColor: colors.canvas }} />
        )}
        <View style={{ gap: 8, paddingHorizontal: 2 }}>
          <Text className="font-jk-semibold text-[12px] text-ink-soft">Template</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole="radiogroup">
            {templateList.map((t) => (
              <Chip key={t.id} label={t.name} selected={draft.template === t.id} onPress={() => change({ template: t.id })} />
            ))}
          </View>
        </View>
        <View style={{ gap: 8, paddingHorizontal: 2 }}>
          <Text className="font-jk-semibold text-[12px] text-ink-soft">Colours · {palette?.id === 'brand' ? 'Your brand colour' : palette?.name}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }} accessibilityRole="radiogroup">
            {PALETTE_CHOICES.map((p) => {
              const on = draft.design.palette === p.id;
              const accent = p.accent ?? brand.accent;
              return (
                <Pressable
                  key={p.id}
                  onPress={() => {
                    haptic.select();
                    change({ design: { ...draft.design, palette: p.id } });
                  }}
                  accessibilityRole="radio"
                  accessibilityLabel={p.id === 'brand' ? 'Your brand colour' : p.name}
                  accessibilityState={{ checked: on }}
                  hitSlop={3}
                >
                  <View style={{ width: 44, height: 44, borderRadius: 22, padding: 3, borderWidth: 2, borderColor: on ? colors.brand : 'transparent' }}>
                    <View style={{ flex: 1, borderRadius: 18, overflow: 'hidden', flexDirection: 'row', borderWidth: 1, borderColor: colors.line }}>
                      <View style={{ flex: 1, backgroundColor: p.bg }} />
                      <View style={{ flex: 1, backgroundColor: accent }} />
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
        <View style={{ gap: 8, paddingHorizontal: 2, paddingBottom: 4 }}>
          <Text className="font-jk-semibold text-[12px] text-ink-soft">Title font</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole="radiogroup">
            {TYPEFACE_CHOICES.map((f) => {
              const on = draft.design.type === f.id;
              return (
                <Pressable
                  key={f.id}
                  onPress={() => {
                    haptic.select();
                    change({ design: { ...draft.design, type: f.id } });
                  }}
                  accessibilityRole="radio"
                  accessibilityLabel={f.name}
                  accessibilityState={{ checked: on }}
                >
                  <View style={{ height: 40, paddingHorizontal: 16, borderRadius: 20, borderWidth: 1.5, justifyContent: 'center', borderColor: on ? colors.brand : colors.edge, backgroundColor: on ? colors.brand : colors.card }}>
                    <Text style={{ fontFamily: f.font, fontSize: 15 * f.scale, color: on ? colors.white : colors.brandDeep }}>{f.name}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      {/* ---------------------------------------------------------- slides */}
      <View className="mt-5 flex-row items-end justify-between px-1">
        <SectionTitle>{`Slides · ${slides.length}`}</SectionTitle>
        <Text className="mb-2 font-jk text-[12px] text-muted">Tap a slide to edit it</Text>
      </View>
      <View className="gap-2.5">
        {slides.map((s, i) => {
          const kind = layoutOf(s, i);
          const expanded = open === s.uid;
          const thumbW = 112;
          return (
            <View key={s.uid} style={{ borderRadius: 20, backgroundColor: colors.card, boxShadow: shadow.soft, padding: 10 }}>
              <Pressable
                onPress={() => {
                  haptic.select();
                  setOpen(expanded ? null : s.uid);
                }}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                accessibilityLabel={`Slide ${i + 1}, ${LAYOUT_NAMES[kind]}: ${s.title}. ${expanded ? 'Close' : 'Edit'}`}
              >
                {expanded ? (
                  <View style={{ gap: 8 }}>
                    <SlideView {...slideProps(s, i)} source={s.source} source2={s.source2} width={cardW} radius={12} />
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2 }}>
                      <Text className="font-jk-semibold text-[13px] text-ink">
                        Slide {i + 1} · {LAYOUT_NAMES[kind]}
                      </Text>
                      <View style={{ transform: [{ rotate: '180deg' }] }}>
                        <ChevronDown size={18} color={colors.muted} strokeWidth={2.2} />
                      </View>
                    </View>
                  </View>
                ) : (
                  <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                    <View pointerEvents="none">
                      <SlideView {...slideProps(s, i)} source={thumb(s.source)} source2={s.source2 ? thumb(s.source2) : undefined} width={thumbW} radius={8} titleLines={1} />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text className="font-jk text-[11px] text-muted">
                        {i + 1} · {LAYOUT_NAMES[kind]}
                      </Text>
                      <Text className="font-jk-semibold text-[14px] text-ink" numberOfLines={2}>
                        {s.title || 'Untitled'}
                      </Text>
                      {s.caption || s.body ? (
                        <Text className="font-jk text-[12px] text-muted" numberOfLines={1}>
                          {s.caption || s.body}
                        </Text>
                      ) : null}
                    </View>
                    <ChevronDown size={18} color={colors.muted} strokeWidth={2.2} />
                  </View>
                )}
              </Pressable>

              {expanded ? (
                <View style={{ gap: 12, marginTop: 12, paddingHorizontal: 2 }}>
                  {i > 0 ? (
                    <View style={{ gap: 8 }}>
                      <Text className="font-jk-semibold text-[12px] text-ink-soft">Layout</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole="radiogroup">
                        {LAYOUTS.map((l) => (
                          <Chip key={l.id} label={l.label} selected={(s.layout ?? 'photo') === l.id || (l.id === 'photo' && s.layout === 'cover')} onPress={() => setLayout(s, l.id)} />
                        ))}
                      </View>
                    </View>
                  ) : null}

                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    {[
                      { src: s.source, label: kind === 'pair' ? 'First photo' : 'Photo', kind: 'photo' as const },
                      ...(kind === 'pair' && s.source2 ? [{ src: s.source2, label: 'Second photo', kind: 'photo2' as const }] : []),
                    ].map((p) => (
                      <Pressable key={p.kind} onPress={() => setPicking({ kind: p.kind, uid: s.uid })} accessibilityRole="button" accessibilityLabel={`Change the ${p.label.toLowerCase()}`} style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 6, borderRadius: 14, backgroundColor: colors.canvas }}>
                          <Image source={thumb(p.src)} style={{ width: 56, height: 40, borderRadius: 8 }} contentFit="cover" accessible={false} />
                          <View style={{ flex: 1 }}>
                            <Text className="font-jk text-[11px] text-muted">{p.label}</Text>
                            <Text className="font-jk-semibold text-[13px] text-brand-deep">Change</Text>
                          </View>
                        </View>
                      </Pressable>
                    ))}
                  </View>

                  <Field
                    label={i === 0 ? 'Deck name (cover title)' : 'Title'}
                    value={s.title}
                    onChange={(t) => patchSlide(s.uid, { title: t })}
                    max={i === 0 ? DECK_TITLE_MAX : TITLE_MAX}
                    placeholder={i === 0 ? deck.title : 'Slide title'}
                  />
                  {kind === 'feature' || kind === 'text' || s.layout === 'feature' || s.layout === 'text' ? (
                    <Field label="Paragraph" value={s.body ?? ''} onChange={(t) => patchSlide(s.uid, { body: t })} max={BODY_MAX} placeholder="A few sentences about this space or the project" multiline lines={4} />
                  ) : (
                    <Field
                      label={i === 0 ? 'Subtitle' : kind === 'closing' ? 'Next step' : 'Caption'}
                      value={s.caption ?? ''}
                      onChange={(t) => patchSlide(s.uid, { caption: t })}
                      max={CAPTION_MAX}
                      placeholder={kind === 'closing' ? 'e.g. Call me to book a site visit this week.' : 'One short line'}
                      multiline
                      lines={2}
                    />
                  )}
                  {kind === 'closing' ? <Text className="px-1 font-jk text-[12px] text-muted">Your name, company, email, phone and website are added from your profile.</Text> : null}

                  {kind === 'text' || s.layout === 'text' ? (
                    <View style={{ gap: 8 }}>
                      <Text className="font-jk-semibold text-[12px] text-ink-soft">Facts</Text>
                      {(s.facts ?? []).map((f, k) => (
                        <View key={k} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                          <TextInput
                            value={f.value}
                            onChangeText={(t) => setFact(s, k, { value: oneLine(t).slice(0, FACT_VALUE_MAX) })}
                            placeholder="240"
                            placeholderTextColor={colors.placeholder}
                            accessibilityLabel={`Fact ${k + 1} value`}
                            maxLength={FACT_VALUE_MAX}
                            style={[...inputStyle, { flex: 1, fontFamily: fonts.semibold }]}
                          />
                          <TextInput
                            value={f.label}
                            onChangeText={(t) => setFact(s, k, { label: oneLine(t).slice(0, FACT_LABEL_MAX) })}
                            placeholder="Homes"
                            placeholderTextColor={colors.placeholder}
                            accessibilityLabel={`Fact ${k + 1} label`}
                            maxLength={FACT_LABEL_MAX}
                            style={[...inputStyle, { flex: 1.4 }]}
                          />
                          <SmallButton icon={X} label={`Remove fact ${k + 1}`} tint={colors.danger} onPress={() => patchSlide(s.uid, { facts: (s.facts ?? []).filter((_, j) => j !== k) })} />
                        </View>
                      ))}
                      {(s.facts?.length ?? 0) < FACTS_MAX ? (
                        <Pressable onPress={() => patchSlide(s.uid, { facts: [...(s.facts ?? []), { label: '', value: '' }] })} accessibilityRole="button" accessibilityLabel="Add a fact" style={{ alignSelf: 'flex-start' }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: 12, borderRadius: 18, backgroundColor: colors.sky }}>
                            <Plus size={15} color={colors.brand} strokeWidth={2.4} />
                            <Text className="font-jk-semibold text-[13px] text-brand-deep">Add a fact</Text>
                          </View>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}

                  <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingTop: 2 }}>
                    <SmallButton icon={ArrowUp} label={`Move slide ${i + 1} up`} onPress={() => move(i, -1)} disabled={i === 0} />
                    <SmallButton icon={ArrowDown} label={`Move slide ${i + 1} down`} onPress={() => move(i, 1)} disabled={i === slides.length - 1} />
                    <SmallButton icon={Copy} label={`Copy slide ${i + 1}`} onPress={() => duplicate(i)} disabled={slides.length >= MAX_SLIDES} />
                    <SmallButton icon={Trash2} label={`Remove slide ${i + 1}`} onPress={() => remove(i)} disabled={slides.length <= MIN_SLIDES} tint={colors.danger} />
                  </View>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>

      <Pressable onPress={() => setPicking({ kind: 'add' })} disabled={slides.length >= MAX_SLIDES || !loaded} accessibilityRole="button" accessibilityLabel="Add a slide" style={{ marginTop: 12 }}>
        <View style={{ height: 52, borderRadius: 18, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.edge, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: slides.length >= MAX_SLIDES ? 0.4 : 1 }}>
          <ImagePlus size={18} color={colors.brand} strokeWidth={2} />
          <Text className="font-jk-semibold text-[14px] text-brand-deep">Add a slide</Text>
        </View>
      </Pressable>
      <Text className="mt-3 px-2 text-center font-jk text-[12px] text-muted">
        A deck keeps {MIN_SLIDES} to {MAX_SLIDES} slides. The first slide is always the cover.
      </Text>

      <PhotoSheet
        open={picking !== null}
        title={picking?.kind === 'add' ? 'Photo for the new slide' : picking?.kind === 'photo2' ? 'Second photo' : 'Choose a photo'}
        photos={gallery}
        current={picking?.kind === 'photo2' ? pickingSlide?.source2?.id : pickingSlide?.source.id}
        onPick={pickPhoto}
        onClose={() => setPicking(null)}
      />
    </PageShell>
  );
}
