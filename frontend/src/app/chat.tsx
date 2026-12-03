import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ArrowRight, ChevronRight, Plus, RotateCcw, WandSparkles, X } from 'lucide-react-native';
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AiBubble, MeBubble, Mention, TypingBubble } from '@/components/chat/Bubbles';
import { Chip } from '@/components/chat/Chip';
import { Composer } from '@/components/chat/Composer';
import { AddPhotosSheet } from '@/components/chat/AddPhotosSheet';
import { MENTION_ROW_H, MentionSheet } from '@/components/chat/MentionSheet';
import { GlowBackground } from '@/components/glow/GlowBackground';
import type { GlowBlob } from '@/components/glow/types';
import { IconButton } from '@/components/ui/Button';
import { PressableScale } from '@/components/ui/PressableScale';
import { SlideView } from '@/components/SlideView';
import { TopBar } from '@/components/ui/TopBar';
import { useBrand } from '@/data/brand';
import {
  type Asset,
  type Client,
  coverTitle,
  type DeckType,
  deckTypes,
  findClient,
  MIN_DECK_PHOTOS,
  photoChoices,
  pickPhotosFor,
  slideChoices,
  SLIDES_MAX,
  SLIDES_MIN,
  SAMPLE_PHOTO,
  slidePhoto,
  thumb,
  typedSlides,
  useClients,
} from '@/data/clients';
import { errorMessage } from '@/api/client';
import { showError } from '@/lib/confirm';
import { understand } from '@/services/assistant';
import { setPickHandler } from '@/data/photoPick';
import { createDeck } from '@/data/app';
import { rememberDetail } from '@/data/deckEdits';
import { firstName, useSession } from '@/data/session';
import { useSettings } from '@/data/settings';
import { getTemplate, type TemplateId, useDefaultTemplate, useTemplates } from '@/data/templates';
import { haptic } from '@/hooks/haptics';
import { useKeyboardShown } from '@/hooks/useKeyboardShown';
import { colors, glow, shadow } from '@/theme/tokens';
import { FadeEdges } from '@/components/FadeEdges';

const BLOBS: readonly GlowBlob[] = [
  { x: 0.55, y: 0.8, r: 0.66, color: glow.mid, opacity: 0.45, drift: 28 },
  { x: 0.05, y: -0.03, r: 0.4, color: glow.mist, drift: 22, phase: 0.5 },
];

/** Clients one chat can tag, and decks one build can make (clients x photo sets). */
const MAX_TAGS = 4;
const MAX_DECKS = 8;
/** Decks written at the same time (each is a Claude call on the server). */
const PARALLEL = 3;

/** One deck to build: a client and a photo set, with the photos proposed for it. */
/** One deck of a build. `skipped`: left out of a batch at the review step. */
type Job = { key: string; client: Client; choice: string; pool: Asset[]; removed: Asset[]; note?: string; skipped?: boolean };
/** A deck the build made. */
type Built = { id: string; title: string; client: Client; choice: string; cover: Asset | null };

type Msg =
  | { id: number; role: 'me'; text: string; mentions?: Client[] }
  | { id: number; role: 'ai'; kind: 'greet' | 'needTag' | 'askSlides' | 'badSlides' }
  | { id: number; role: 'ai'; kind: 'say'; text: string }
  | { id: number; role: 'ai'; kind: 'askPhotos'; clients: Client[] }
  | { id: number; role: 'ai'; kind: 'askTemplate'; client: Client }
  | { id: number; role: 'ai'; kind: 'review'; slides: number; note?: string }
  | { id: number; role: 'ai'; kind: 'confirm'; slides: number; deck: DeckType; built: Built[]; failed: string[]; photos: number; template: string; note?: string | null };

/** Omit that keeps each variant of a union separate. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type NewMsg = DistributiveOmit<Msg, 'id'>;

type Stage = 'compose' | 'photos' | 'slides' | 'template' | 'review' | 'done';

const TYPING_MS = 900;
const MENTION_RE = /(?:^|\s)@([^@\n]{0,24})$/;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** "an 8-slide", "a 12-slide". */
const article = (n: number) => (/^(8|11|18)/.test(String(n)) ? 'an' : 'a');
/** "Highrize", "Highrize and Elysium", "A, B and C". */
const names = (list: readonly { name: string }[]) => (list.length < 2 ? (list[0]?.name ?? '') : `${list.slice(0, -1).map((c) => c.name).join(', ')} and ${list[list.length - 1]!.name}`);
/** A deck type named in the message ("make a proposal for…"), if any. */
const typeIn = (text: string) => deckTypes.find((t) => new RegExp(`\\b${t}`, 'i').test(text));
const isHandPicked = (choice: string) => choice.includes('hand-picked');

function asDeck(v: string | string[] | undefined): DeckType {
  const raw = Array.isArray(v) ? v[0] : v;
  return deckTypes.find((t) => t.toLowerCase() === (raw ?? '').toLowerCase()) ?? 'Portfolio';
}

/** Runs `tasks` at most `limit` at a time, in order; settles like Promise.allSettled. */
async function settleInBatches<T>(tasks: (() => Promise<T>)[], limit: number, onSettled: () => void): Promise<PromiseSettledResult<T>[]> {
  const out: PromiseSettledResult<T>[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      try {
        out[i] = { status: 'fulfilled', value: await tasks[i]!() };
      } catch (reason) {
        out[i] = { status: 'rejected', reason };
      }
      onSettled();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return out;
}

/** 03 Tag a client + 04 AI asks — one live conversation. One build can make several decks: one per client tagged and photo set picked. */
export default function Chat() {
  const params = useLocalSearchParams<{ client?: string; type?: string; focus?: string }>();
  const insets = useSafeAreaInsets();
  const keyboardShown = useKeyboardShown();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const nextId = useRef(2);

  const [deck, setDeck] = useState<DeckType>(() => asDeck(params.type));
  const clients = useClients();
  const [tagged, setTagged] = useState<Client[]>(() => {
    const c = params.client ? findClient(params.client) : undefined;
    return c ? [c] : [];
  });
  // Pre-filled text ends with a space so typing "@" straight away opens the client list.
  const [draft, setDraft] = useState(() => (params.client || params.type ? `Make a ${asDeck(params.type).toLowerCase()} for ` : ''));
  const [messages, setMessages] = useState<Msg[]>([{ id: 1, role: 'ai', kind: 'greet' }]);
  const [stage, setStage] = useState<Stage>('compose');
  const [typing, setTyping] = useState(false);
  const [subjects, setSubjects] = useState<Client[]>([]);
  // The photo sets picked: each makes its own deck (for every client).
  const [photoPicks, setPhotoPicks] = useState<string[]>([]);
  const [slidePick, setSlidePick] = useState<string | null>(null);
  // 'auto' = Claude chooses the template when it writes the deck.
  const [templatePick, setTemplatePick] = useState<TemplateId | 'auto' | null>(null);
  const defaultTemplate = useDefaultTemplate();
  // The templates come from the API; `aiWrites` = Claude writes decks there (and can choose one).
  const { list: templateList, ai: aiWrites } = useTemplates();
  // The person's own words, sent with the build so Claude writes the deck from them.
  const requestText = useRef<string | null>(null);
  // Review step: one entry per deck, with the photos proposed for it and the ones taken out.
  const [jobs, setJobs] = useState<Job[]>([]);
  const { width: screenW } = useWindowDimensions();
  const brand = useBrand();
  const [focused, setFocused] = useState(false);
  const [built, setBuilt] = useState<Built[]>([]);
  const [building, setBuilding] = useState<{ done: number; total: number } | null>(null);
  const { user, drive } = useSession();
  const { defaultSlides } = useSettings();

  // Never let a pending reply fire after the screen is gone.
  useEffect(() => {
    const set = timers.current;
    return () => {
      set.forEach(clearTimeout);
      set.clear();
    };
  }, []);

  const later = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timers.current.delete(id);
      fn();
    }, ms);
    timers.current.add(id);
  }, []);

  const push = useCallback((m: NewMsg) => {
    const id = nextId.current++;
    setMessages((prev) => [...prev, { ...m, id } as Msg]);
  }, []);

  /** Shows the typing dots, then the assistant's message. */
  const reply = useCallback(
    (m: NewMsg, after?: () => void) => {
      setTyping(true);
      later(() => {
        setTyping(false);
        push(m);
        haptic.tap();
        after?.();
      }, TYPING_MS);
    },
    [later, push],
  );

  const mentionQuery = useMemo(() => {
    if (stage !== 'compose' && stage !== 'done') return null;
    const m = MENTION_RE.exec(draft);
    return m ? (m[1] ?? '').trim().toLowerCase() : null;
  }, [draft, stage]);

  // Tagged clients stay in the list (ticked), so the sheet is a multi-pick: tap to tick or untick.
  const matches = useMemo(
    () => (mentionQuery === null ? [] : clients.filter((c) => c.name.toLowerCase().split(' ').some((w) => w.startsWith(mentionQuery)) || c.name.toLowerCase().startsWith(mentionQuery))),
    [mentionQuery, clients],
  );

  /** Ticks or unticks a client. The sheet stays open, with the full list back, so several can be picked in a row. */
  const toggleTag = (c: Client) => {
    const on = tagged.some((t) => t.id === c.id);
    if (!on && tagged.length >= MAX_TAGS) {
      haptic.warn();
      return;
    }
    setTagged((list) => (on ? list.filter((t) => t.id !== c.id) : [...list, c]));
    setDraft((d) => d.replace(MENTION_RE, (m) => (/^\s/.test(m) ? ' @' : '@')));
  };

  /** Closes the @ sheet: drops the "@…" from the message and keeps the ticked clients. */
  const doneTagging = () => {
    const rest = draft.replace(MENTION_RE, '').trimEnd();
    setDraft(rest.length > 0 ? `${rest} ` : tagged.length ? `Make a ${deck.toLowerCase()} for ` : '');
  };

  /** The composer's @ button: opens the client list, or closes it if it's open. */
  const tagButton = () => {
    if (mentionQuery !== null) return doneTagging();
    setDraft((d) => (d.length === 0 || /\s$/.test(d) ? `${d}@` : `${d} @`));
  };

  const send = () => {
    if (typing) return;
    // An open "@…" is the client list's filter, not part of the message.
    const text = (mentionQuery !== null ? draft.replace(MENTION_RE, '') : draft).trim();
    // While a question is open, a typed message answers it.
    if (stage === 'slides') {
      if (!text) return;
      setDraft('');
      const n = typedSlides(text);
      if (n === null) {
        push({ role: 'me', text });
        reply({ role: 'ai', kind: 'badSlides' });
        return;
      }
      answerSlides(`${n} slides`);
      return;
    }
    if (stage === 'photos') {
      if (!text) return;
      setDraft('');
      answerPhotos([text]);
      return;
    }
    // After a build, a new message starts a fresh conversation (the finished one is cleared).
    if (stage === 'done') {
      if (!text && !tagged.length) return;
      const list = tagged;
      reset();
      startRequest(text, list, asDeck(params.type));
      return;
    }
    if (stage !== 'compose') return;
    startRequest(text, tagged, deck);
  };

  /**
   * A typed request goes to the assistant first: it finds the clients and any answers already given
   * ("10-slide interiors and exteriors portfolios for Highrize and Elysium, bold template"), and the
   * chat skips those questions. If the assistant can't be reached, the chat carries on the usual way.
   */
  const startRequest = (text: string, list: Client[], baseType: DeckType) => {
    if (!text) return startScripted(text, list, baseType);
    requestText.current = text;
    push({ role: 'me', text, mentions: list });
    setDraft('');
    setTyping(true);
    understand(
      text,
      list.map((c) => c.id),
    )
      .then((u) => {
        setTyping(false);
        // The clients the request names, then the ones tagged with @.
        const ids = [...(u.clientIds ?? (u.clientId ? [u.clientId] : [])), ...list.map((c) => c.id)];
        const who = [...new Set(ids)].map((id) => findClient(id)).filter((c): c is Client => !!c).slice(0, MAX_TAGS);
        if (!who.length) {
          reply({ role: 'ai', kind: u.source === 'ai' ? 'say' : 'needTag', text: u.reply } as NewMsg);
          return;
        }
        const type = u.deckType ?? typeIn(text) ?? baseType;
        setDeck(type);
        setTagged([]);
        setSubjects(who);
        const picks = u.photoChoices?.length ? u.photoChoices : u.photoChoice ? [u.photoChoice] : [];
        const slides = u.slides ? `${u.slides} slides` : null;
        if (picks.length) setPhotoPicks(picks);
        if (slides) setSlidePick(slides);
        if (u.template) setTemplatePick(u.template);
        push({ role: 'ai', kind: 'say', text: u.reply });
        haptic.tap();
        if (!picks.length) return reply({ role: 'ai', kind: 'askPhotos', clients: who }, () => setStage('photos'));
        if (!slides) return reply({ role: 'ai', kind: 'askSlides' }, () => setStage('slides'));
        if (!u.template) return reply({ role: 'ai', kind: 'askTemplate', client: who[0]! }, () => setStage('template'));
        void showReview(who, picks, slides);
      })
      .catch(() => {
        setTyping(false);
        startScripted(text, list, baseType, true);
      });
  };

  /** The step-by-step flow (also the fallback when the assistant is unreachable). */
  const startScripted = (text: string, list: Client[], baseType: DeckType, alreadyShown = false) => {
    if (!list.length) {
      if (!text) return;
      if (!alreadyShown) push({ role: 'me', text });
      setDraft('');
      reply({ role: 'ai', kind: 'needTag' });
      return;
    }
    // A deck type typed in the message wins over the one the chat was opened with.
    const type = typeIn(text) ?? baseType;
    setDeck(type);
    if (!alreadyShown) push({ role: 'me', text: text || `Make a ${type.toLowerCase()} for`, mentions: list });
    setDraft('');
    setTagged([]);
    setSubjects(list);
    reply({ role: 'ai', kind: 'askPhotos', clients: list }, () => setStage('photos'));
  };

  const togglePick = (choice: string) => {
    if (stage !== 'photos' || typing) return;
    setPhotoPicks((list) => (list.includes(choice) ? list.filter((c) => c !== choice) : [...list.filter((c) => !isHandPicked(c)), choice]));
  };

  const answerPhotos = (choices: string[]) => {
    if (stage !== 'photos' || typing || !choices.length) return;
    Keyboard.dismiss();
    setPhotoPicks(choices);
    const decks = subjects.length * choices.length;
    push({ role: 'me', text: decks > 1 ? `${choices.join(' + ')} · ${plural(Math.min(decks, MAX_DECKS), 'deck')}` : choices[0]! });
    setStage('slides');
    reply({ role: 'ai', kind: 'askSlides' });
  };

  // Hand-picked photos come back from the photo picker while we're waiting on this question.
  const picked = useRef<Asset[] | null>(null);
  const answerRef = useRef(answerPhotos);
  useEffect(() => {
    answerRef.current = answerPhotos;
  });
  const single = subjects.length === 1 ? subjects[0] : undefined;
  useEffect(() => {
    if (stage !== 'photos' || !single) return;
    setPickHandler((photos) => {
      picked.current = photos;
      answerRef.current([`${photos.length} hand-picked ${photos.length === 1 ? 'photo' : 'photos'}`]);
    });
    return () => setPickHandler(null);
  }, [stage, single]);
  const openPicker = (clientId: string) => {
    if (stage !== 'photos' || typing) return;
    router.push({ pathname: '/photos', params: { client: clientId, mode: 'pick' } });
  };

  const answerSlides = (choice: string) => {
    if (stage !== 'slides' || typing || !subjects.length) return;
    Keyboard.dismiss();
    setSlidePick(choice);
    push({ role: 'me', text: choice });
    setStage('template');
    reply({ role: 'ai', kind: 'askTemplate', client: subjects[0]! });
  };

  const answerTemplate = (id: TemplateId | 'auto') => {
    if (stage !== 'template' || typing || !subjects.length || !slidePick) return;
    setTemplatePick(id);
    push({ role: 'me', text: id === 'auto' ? 'You choose the template' : `${getTemplate(id).name} template` });
    void showReview(subjects, photoPicks, slidePick);
  };

  /** Counts photo picks, so an answer that arrives after "New chat" is dropped. */
  const reviewRun = useRef(0);

  /**
   * Shows the photos that will go into each deck, so the user can take out any they don't like.
   * One deck per client and photo set. A typed photo answer ("the pool and the garden") is read by
   * the API (Claude, against what each photo shows); the typing dots show while it looks.
   */
  const showReview = async (list: Client[], choices: string[], slides: string) => {
    setStage('review');
    const run = ++reviewRun.current;
    setTyping(true);
    const wanted = list.flatMap((client) => (choices.length ? choices : ['Best of everything']).map((choice) => ({ client, choice })));
    const plan = wanted.slice(0, MAX_DECKS);
    const next = await Promise.all(
      plan.map(async ({ client, choice }): Promise<Job> => {
        const handPicked = isHandPicked(choice) && list.length === 1 && picked.current?.length ? picked.current : null;
        const got = handPicked ? { photos: handPicked, note: undefined } : await pickPhotosFor(client, isHandPicked(choice) ? 'Best of everything' : choice);
        return { key: `${client.id}:${choice}`, client, choice, pool: got.photos, removed: [], note: got.note };
      }),
    );
    if (run !== reviewRun.current) return;
    setJobs(next);
    const capped = wanted.length > plan.length ? `That’s more than ${MAX_DECKS} decks, so I’ll make the first ${MAX_DECKS}.` : undefined;
    const one = next.length === 1 ? next[0]!.note : undefined;
    reply({ role: 'ai', kind: 'review', slides: Number.parseInt(slides, 10) || 12, note: [one, capped].filter(Boolean).join(' ') || undefined });
  };

  const keptOf = (j: Job) => j.pool.filter((a) => !j.removed.includes(a));
  // A deck keeps at least MIN_DECK_PHOTOS photos, or all of them when fewer of that kind exist.
  const minKeepOf = (j: Job) => Math.min(MIN_DECK_PHOTOS, j.pool.length);
  const hasPhotos = (j: Job) => keptOf(j).length >= Math.max(1, minKeepOf(j));
  const buildable = jobs.filter((j) => !j.skipped && hasPhotos(j));
  const updateJob = (key: string, fn: (j: Job) => Job) => setJobs((list) => list.map((j) => (j.key === key ? fn(j) : j)));
  // In a batch, any deck can be left out, as long as one is still made.
  const toggleSkip = (j: Job) => {
    if (stage !== 'review' || (!j.skipped && buildable.length <= 1 && buildable.includes(j))) return;
    haptic.select();
    updateJob(j.key, (x) => ({ ...x, skipped: !x.skipped }));
  };
  const removePhoto = (j: Job, a: Asset) => {
    if (stage !== 'review' || keptOf(j).length <= minKeepOf(j)) return;
    haptic.tap();
    updateJob(j.key, (x) => ({ ...x, removed: [...x.removed, a] }));
  };
  const restorePhoto = (j: Job, a: Asset) => {
    if (stage !== 'review') return;
    haptic.select();
    updateJob(j.key, (x) => ({ ...x, removed: x.removed.filter((r) => r !== a) }));
  };
  // The client's photos that aren't in this deck at all (removed ones come back from their own row).
  const notInDeck = (j: Job) => {
    const inDeck = new Set(j.pool.map((a) => a.id));
    return (findClient(j.client.id) ?? j.client).gallery.filter((a) => !inDeck.has(a.id));
  };
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const addingJob = stage === 'review' ? jobs.find((j) => j.key === addingTo) : undefined;
  const addPhotos = (key: string, photos: Asset[]) => {
    haptic.tap();
    updateJob(key, (x) => ({ ...x, pool: [...x.pool, ...photos] }));
  };

  const build = async () => {
    if (building || stage !== 'review' || typing || !subjects.length || !slidePick || !templatePick || !buildable.length) return;
    const slides = Number.parseInt(slidePick, 10) || 12;
    const batch = buildable.length > 1;
    // Every build makes new decks (it never replaces one). The kept photos become each deck's slides.
    setBuilding({ done: 0, total: buildable.length });
    const results = await settleInBatches(
      buildable.map((j) => async () => {
        // With several decks, Claude is told which one this is, so it writes each for its own photos.
        const own = batch ? `This is one of ${buildable.length} decks made together: the ${j.choice.toLowerCase()} deck for ${j.client.name}.` : '';
        const request = [requestText.current ?? '', own].filter(Boolean).join('\n').slice(0, 500) || undefined;
        // The API writes the deck: with Claude there, it chooses the template (for 'auto'), orders the
        // photos and writes the name, titles and captions from the photos and the request.
        const created = await createDeck({ clientId: j.client.id, type: deck, slides, photoIds: keptOf(j).map((a) => a.id), template: templatePick, request });
        rememberDetail(created);
        return { created, job: j };
      }),
      PARALLEL,
      () => setBuilding((b) => (b ? { ...b, done: b.done + 1 } : b)),
    );
    setBuilding(null);
    const made = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [`${buildable[i]!.client.name} · ${buildable[i]!.choice}: ${errorMessage(r.reason)}`] : []));
    if (!made.length) {
      showError(batch ? 'Couldn’t build the decks' : 'Couldn’t build the deck', errorMessage((results[0] as PromiseRejectedResult | undefined)?.reason));
      haptic.warn();
      return;
    }
    const list: Built[] = made.map(({ created, job }) => ({
      id: created.id,
      title: created.title,
      client: job.client,
      choice: job.choice,
      cover: created.slideList[0] ? slidePhoto(created.slideList[0].photoId, created.slideList[0].url) : (keptOf(job)[0] ?? null),
    }));
    setBuilt(list);
    const changed = jobs.some((j) => j.removed.length);
    push({ role: 'me', text: batch ? `Build ${plural(buildable.length, 'deck')}` : changed ? `Use these ${plural(keptOf(buildable[0]!).length, 'photo')}` : 'Looks good, build it' });
    setStage('done');
    const first = made[0]!.created;
    const note = !batch && first.writer === 'ai' ? first.note : null;
    reply(
      { role: 'ai', kind: 'confirm', slides, deck, built: list, failed, photos: Math.min(keptOf(buildable[0]!).length, slides), template: getTemplate(first.template).name, note },
      () => {
        // One deck opens straight away (as before); several stay listed here to open one by one.
        if (batch) {
          haptic.success();
          return;
        }
        later(() => {
          haptic.success();
          router.push({ pathname: '/creating', params: { deck: first.id } });
        }, 1200);
      },
    );
  };

  const reset = () => {
    timers.current.forEach(clearTimeout);
    timers.current.clear();
    reviewRun.current++;
    setMessages([{ id: nextId.current++, role: 'ai', kind: 'greet' }]);
    setStage('compose');
    setTyping(false);
    setSubjects([]);
    setPhotoPicks([]);
    picked.current = null;
    setSlidePick(null);
    setTemplatePick(null);
    requestText.current = null;
    setJobs([]);
    setBuilt([]);
    setBuilding(null);
    setDeck(asDeck(params.type));
    setTagged([]);
    setDraft('');
  };

  const suggest = (type: DeckType, clientId: string) => {
    setDeck(type);
    const c = findClient(clientId);
    setTagged(c ? [c] : []);
    setDraft(`Make a ${type.toLowerCase()} for `);
  };

  const showSuggestions = stage === 'compose' && messages.length === 1 && !typing && mentionQuery === null;
  const question = stage === 'photos' ? 1 : stage === 'slides' ? 2 : stage === 'template' ? 3 : 0;
  const batchSize = Math.min(MAX_DECKS, Math.max(1, subjects.length) * Math.max(1, photoPicks.length));

  return (
    <View className="flex-1 bg-canvas">
      <StatusBar style="dark" />
      <GlowBackground blobs={BLOBS} />
      {/* 'padding' on both platforms: with Android edge-to-edge the window no longer resizes for the keyboard. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View className="px-5" style={{ paddingTop: insets.top + 10 }}>
          <TopBar
            title="DriveFlow AI"
            subtitle={drive.folderId ? 'Drive synced' : undefined}
            right={<IconButton icon={Plus} label="New chat" tint={colors.brand} onPress={reset} />}
          />
        </View>

        <FadeEdges start={18} end={22} backdrop={{ color: colors.canvas, blobs: BLOBS }}>
        <ScrollView
          ref={scroller}
          className="flex-1"
          contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 22, paddingBottom: 24, gap: 14 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: true })}
        >
          {messages.map((m) => {
            if (m.role === 'me') {
              return (
                <MeBubble key={m.id}>
                  {m.text}
                  {m.mentions?.map((c) => (
                    <Text key={c.id}>
                      {' '}
                      <Mention name={c.name} onDark />
                    </Text>
                  ))}
                </MeBubble>
              );
            }
            switch (m.kind) {
              case 'greet':
                return (
                  <AiBubble key={m.id}>
                    Hi {firstName(user) || 'there'}. Who are we creating for today? Tell me what you need, or tap <Text className="font-jk-semibold text-brand-deep">@</Text> to tick one or more clients. Each one gets its own deck.
                  </AiBubble>
                );
              case 'badSlides':
                return (
                  <AiBubble key={m.id}>
                    Please type a number from {SLIDES_MIN} to {SLIDES_MAX}, or pick one of the suggestions above.
                  </AiBubble>
                );
              case 'say':
                return <AiBubble key={m.id}>{m.text}</AiBubble>;
              case 'needTag':
                return (
                  <AiBubble key={m.id}>
                    Tap <Text className="font-jk-semibold text-brand-deep">@</Text> and tick one or more clients first, so I know which Drive folders to use.
                  </AiBubble>
                );
              case 'askPhotos': {
                const one = m.clients.length === 1 ? m.clients[0]! : null;
                const total = m.clients.reduce((n, c) => n + c.photos, 0);
                const active = stage === 'photos';
                return (
                  <View key={m.id} className="gap-3">
                    <AiBubble
                      extra={
                        <View className="mt-3.5 flex-row flex-wrap gap-2">
                          {(one ? one.gallery.slice(0, 3) : m.clients.map((c) => c.cover).filter((c): c is Asset => !!c).slice(0, 4)).map((src, i) => (
                            <Animated.View key={i}>
                              <Image source={thumb(src)} style={{ width: 56, height: 56, borderRadius: 14 }} contentFit="cover" accessible={false} />
                            </Animated.View>
                          ))}
                          {one ? (
                            <PressableScale
                              onPress={() => openPicker(one.id)}
                              disabled={!active}
                              accessibilityLabel={`See all ${one.photos} photos and choose`}
                              style={{ width: 56, height: 56, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.brand }}
                            >
                              <Text className="font-jk-semibold text-[14px] text-white">+{Math.max(0, one.photos - 3)}</Text>
                            </PressableScale>
                          ) : null}
                        </View>
                      }
                    >
                      {one ? (
                        <>
                          I found <Text className="font-jk-semibold text-brand-deep">{plural(one.photos, 'photo')}</Text> in {drive.folder ?? 'Projects'} / {one.name}. Which ones should I use?
                        </>
                      ) : (
                        <>
                          I found <Text className="font-jk-semibold text-brand-deep">{plural(total, 'photo')}</Text> across {names(m.clients)}. I’ll make a deck for each. Which photos should I use?
                        </>
                      )}
                    </AiBubble>
                    <Text className="ml-11 font-jk text-[13px] text-muted">Pick one or more (each makes its own deck), or describe what you want below</Text>
                    <View className="ml-11 flex-row flex-wrap gap-2">
                      {photoChoices.map((c) => (
                        <Chip key={c} label={c} multi selected={photoPicks.includes(c)} disabled={!active} onPress={() => togglePick(c)} />
                      ))}
                      {one ? <Chip label="Choose photos…" selected={photoPicks.some(isHandPicked)} disabled={!active} onPress={() => openPicker(one.id)} /> : null}
                    </View>
                    {active && photoPicks.length > 0 && !photoPicks.some(isHandPicked) ? (
                      <PressableScale
                        onPress={() => answerPhotos(photoPicks)}
                        disabled={typing}
                        feedback="press"
                        accessibilityLabel={`Continue with ${photoPicks.join(', ')}`}
                        containerStyle={{ alignSelf: 'flex-start', marginLeft: 44 }}
                        style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.brand, boxShadow: shadow.brand }}
                      >
                        <Text className="font-jk-semibold text-[14px] text-white">{batchSize > 1 ? `Next · ${plural(batchSize, 'deck')}` : 'Next'}</Text>
                        <ArrowRight size={16} color={colors.white} strokeWidth={2.4} />
                      </PressableScale>
                    ) : null}
                  </View>
                );
              }
              case 'askSlides':
                return (
                  <View key={m.id} className="gap-3">
                    <AiBubble>{batchSize > 1 ? 'How many slides should each deck be?' : 'How many slides should it be?'}</AiBubble>
                    <Text className="ml-11 font-jk text-[13px] text-muted">
                      Recommended, or type any number from {SLIDES_MIN} to {SLIDES_MAX}. Your default is {defaultSlides}.
                    </Text>
                    <View className="ml-11 flex-row flex-wrap gap-2">
                      {slideChoices.map((c) => (
                        <Chip key={c} label={c} selected={slidePick === c} disabled={stage !== 'slides'} onPress={() => answerSlides(c)} />
                      ))}
                    </View>
                  </View>
                );
              case 'askTemplate':
                return (
                  <View key={m.id} className="gap-3">
                    <AiBubble>
                      {aiWrites
                        ? batchSize > 1
                          ? 'Which template should I use? Or let me choose one that fits each deck’s photos.'
                          : 'Which template should I use? Or let me choose one that fits your photos.'
                        : 'Which template should I use?'}
                    </AiBubble>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      style={{ marginHorizontal: -20 }}
                      contentContainerStyle={{ gap: 10, paddingLeft: 64, paddingRight: 20 }}
                      accessibilityRole="radiogroup"
                    >
                      {aiWrites ? (
                        <Pressable
                          onPress={() => answerTemplate('auto')}
                          disabled={stage !== 'template'}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: templatePick === 'auto', disabled: stage !== 'template' }}
                          accessibilityLabel="Let AI choose the template that fits your photos"
                        >
                          <View style={{ width: 152, opacity: stage !== 'template' && templatePick !== 'auto' ? 0.45 : 1 }}>
                            <View style={{ borderRadius: 16, borderWidth: 2, borderColor: templatePick === 'auto' ? colors.brand : 'transparent', padding: 2, boxShadow: shadow.soft }}>
                              <View style={{ width: 144, height: 81, borderRadius: 12, alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: colors.brand }}>
                                <WandSparkles size={22} color={colors.white} strokeWidth={2} />
                                <Text className="font-jk-semibold text-[12px] text-white">Fits your photos</Text>
                              </View>
                            </View>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6, paddingHorizontal: 4 }}>
                              <Text className={`font-jk-semibold text-[13px] ${templatePick === 'auto' ? 'text-brand-deep' : 'text-ink'}`}>Let AI choose</Text>
                            </View>
                          </View>
                        </Pressable>
                      ) : null}
                      {templateList.map((t) => {
                        const on = templatePick === t.id;
                        const locked = stage !== 'template';
                        return (
                          <Pressable
                            key={t.id}
                            onPress={() => answerTemplate(t.id)}
                            disabled={locked}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: on, disabled: locked }}
                            accessibilityLabel={`${t.name} template. ${t.blurb}`}
                          >
                            <View style={{ width: 152, opacity: locked && !on ? 0.45 : 1 }}>
                              <View style={{ borderRadius: 16, borderWidth: 2, borderColor: on ? colors.brand : 'transparent', padding: 2, boxShadow: shadow.soft }}>
                                <SlideView
                                  template={t.id}
                                  source={m.client.cover ?? SAMPLE_PHOTO}
                                  title={coverTitle(m.client, deck)}
                                  eyebrow={m.client.name}
                                  kicker={deck}
                                  index={0}
                                  brand={brand.on ? { name: brand.name, accent: brand.accent } : null}
                                  width={144}
                                  radius={12}
                                  titleLines={1}
                                />
                              </View>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6, paddingHorizontal: 4 }}>
                                <Text className={`font-jk-semibold text-[13px] ${on ? 'text-brand-deep' : 'text-ink'}`}>{t.name}</Text>
                                {t.id === defaultTemplate ? <Text className="font-jk text-[11px] text-muted">default</Text> : null}
                              </View>
                            </View>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>
                );
              case 'review': {
                const active = stage === 'review';
                const tile = Math.floor((screenW - 40 - 44 - 20 - 16) / 3);
                const many = jobs.length > 1;
                const first = jobs[0];
                const firstKept = first ? keptOf(first) : [];
                return (
                  <View key={m.id} className="gap-3">
                    <AiBubble>
                      {many ? (
                        <>
                          Here are the photos for your <Text className="font-jk-semibold text-brand-deep">{plural(jobs.length, 'deck')}</Text>, {m.slides} slides each.
                        </>
                      ) : firstKept.length > m.slides ? (
                        <>
                          Here are the photos I picked. Your {m.slides} slides use the first <Text className="font-jk-semibold text-brand-deep">{m.slides}</Text> of these {firstKept.length}.
                        </>
                      ) : (
                        <>
                          Here {firstKept.length === 1 ? 'is the' : 'are the'} <Text className="font-jk-semibold text-brand-deep">{plural(firstKept.length, 'photo')}</Text> I’ll use for your {m.slides} slides.
                        </>
                      )}
                      {active
                        ? many
                          ? ' Tap × on any photo you don’t like, + to add more, or Skip a deck you don’t need.'
                          : first && notInDeck(first).length
                            ? ' Tap × on any you don’t like, or + to add more.'
                            : ' Tap × on any you don’t like.'
                        : ''}
                      {m.note ? ` ${m.note}` : ''}
                    </AiBubble>
                    {jobs.map((j) => {
                      const kept = keptOf(j);
                      const minKeep = minKeepOf(j);
                      const used = Math.min(kept.length, m.slides);
                      const tooFew = kept.length < Math.max(1, minKeep);
                      const lastOne = !j.skipped && buildable.length <= 1 && buildable.includes(j);
                      const header = many ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 2, paddingBottom: j.skipped ? 0 : 8 }}>
                          <Text className="font-jk-semibold text-[14px] text-ink" numberOfLines={1} style={{ flexShrink: 1 }}>
                            {j.client.name}
                          </Text>
                          <Text className="font-jk text-[12px] text-brand-deep" style={{ flex: 1 }} numberOfLines={1}>
                            {j.choice}
                          </Text>
                          {active && !tooFew && !lastOne ? (
                            <Pressable
                              onPress={() => toggleSkip(j)}
                              hitSlop={8}
                              accessibilityRole="button"
                              accessibilityLabel={j.skipped ? `Add back the ${j.choice} deck for ${j.client.name}` : `Skip the ${j.choice} deck for ${j.client.name}`}
                              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: colors.sky }}
                            >
                              {j.skipped ? <RotateCcw size={13} color={colors.brand} strokeWidth={2.4} /> : <X size={13} color={colors.brand} strokeWidth={2.6} />}
                              <Text className="font-jk-semibold text-[12px] text-brand-deep">{j.skipped ? 'Add back' : 'Skip'}</Text>
                            </Pressable>
                          ) : null}
                        </View>
                      ) : null;
                      if (j.skipped) {
                        return (
                          <View key={j.key} style={{ marginLeft: 44, borderRadius: 22, padding: 10, backgroundColor: 'rgba(255,255,255,0.55)' }}>
                            {header}
                            <Text className="mt-1 px-1 font-jk text-[12px] text-muted">Skipped · this deck won’t be made.</Text>
                          </View>
                        );
                      }
                      return (
                        <View key={j.key} style={{ marginLeft: 44, borderRadius: 22, padding: 10, backgroundColor: 'rgba(255,255,255,0.85)', boxShadow: shadow.soft }}>
                          {header}
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                            {kept.map((src, i) => (
                              <View key={src.id} style={{ width: tile, height: tile, borderRadius: 14, overflow: 'hidden' }}>
                                <Image source={thumb(src)} style={{ width: '100%', height: '100%' }} contentFit="cover" accessible={false} />
                                <View style={{ position: 'absolute', left: 6, top: 6, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(18,21,42,0.55)' }}>
                                  <Text className="font-jk-bold text-[11px] text-white">{i + 1}</Text>
                                </View>
                                {active && kept.length > minKeep ? (
                                  <Pressable onPress={() => removePhoto(j, src)} hitSlop={9} accessibilityRole="button" accessibilityLabel={`Remove photo ${i + 1}${many ? ` from ${j.client.name} ${j.choice}` : ''}`} style={{ position: 'absolute', right: 5, top: 5 }}>
                                    <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white, boxShadow: shadow.soft }}>
                                      <X size={15} color={colors.danger} strokeWidth={2.6} />
                                    </View>
                                  </Pressable>
                                ) : null}
                              </View>
                            ))}
                            {active && notInDeck(j).length > 0 ? (
                              // Hidden once every photo of the client is in the deck.
                              <Pressable
                                onPress={() => {
                                  haptic.select();
                                  setAddingTo(j.key);
                                }}
                                accessibilityRole="button"
                                accessibilityLabel={`Add photos${many ? ` to ${j.client.name} ${j.choice}` : ''}, ${notInDeck(j).length} more available`}
                              >
                                <View
                                  style={{
                                    width: tile,
                                    height: tile,
                                    borderRadius: 14,
                                    borderWidth: 1.5,
                                    borderStyle: 'dashed',
                                    borderColor: 'rgba(47,69,255,0.4)',
                                    backgroundColor: colors.sky,
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: 2,
                                  }}
                                >
                                  <Plus size={22} color={colors.brand} strokeWidth={2.4} />
                                  <Text className="mt-0.5 font-jk-semibold text-[13px] text-brand-deep">Add</Text>
                                  <Text className="font-jk text-[11px] text-muted">{notInDeck(j).length} more</Text>
                                </View>
                              </Pressable>
                            ) : null}
                          </View>
                          {j.removed.length > 0 ? (
                            <View style={{ marginTop: 12 }}>
                              <Text className="font-jk text-[12px] text-muted">{active ? 'Removed · tap to put back' : 'Removed'}</Text>
                              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                                {j.removed.map((src, i) => (
                                  <Pressable key={src.id} onPress={() => restorePhoto(j, src)} disabled={!active} accessibilityRole="button" accessibilityLabel={`Put back removed photo ${i + 1}`}>
                                    <View style={{ width: 52, height: 52, borderRadius: 12, overflow: 'hidden' }}>
                                      <Image source={thumb(src)} style={{ width: '100%', height: '100%', opacity: 0.45 }} contentFit="cover" accessible={false} />
                                      {active ? (
                                        <View style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
                                          <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white }}>
                                            <RotateCcw size={14} color={colors.brand} strokeWidth={2.4} />
                                          </View>
                                        </View>
                                      ) : null}
                                    </View>
                                  </Pressable>
                                ))}
                              </View>
                            </View>
                          ) : null}
                          <Text className="mt-3 px-1 font-jk text-[12px] text-muted">
                            {tooFew
                              ? many
                                ? 'No photos for this one, so it will be skipped.'
                                : 'There are no photos to build from. Tap + for a new chat and choose others.'
                              : `${m.slides} slides from ${plural(used, 'photo')}${active && minKeep === MIN_DECK_PHOTOS && kept.length <= MIN_DECK_PHOTOS ? `. A deck needs at least ${MIN_DECK_PHOTOS}.` : ''}${many && j.note ? ` ${j.note}` : ''}`}
                          </Text>
                        </View>
                      );
                    })}
                    {active ? (
                      <PressableScale
                        onPress={build}
                        disabled={!buildable.length || !!building}
                        feedback="press"
                        accessibilityLabel={buildable.length > 1 ? `Build ${plural(buildable.length, 'deck')}` : `Build deck with ${plural(Math.min(buildable[0] ? keptOf(buildable[0]).length : firstKept.length, m.slides), 'photo')}`}
                        containerStyle={{ alignSelf: 'flex-start', marginLeft: 44 }}
                        style={{ height: 46, paddingHorizontal: 20, borderRadius: 23, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.brand, boxShadow: shadow.brand, opacity: buildable.length ? 1 : 0.45 }}
                      >
                        <WandSparkles size={17} color={colors.white} strokeWidth={2} />
                        <Text className="font-jk-semibold text-[15px] text-white">
                          {building
                            ? building.total > 1
                              ? `Designing ${Math.min(building.done + 1, building.total)} of ${building.total}…`
                              : aiWrites
                                ? 'Designing your deck…'
                                : 'Building…'
                            : buildable.length > 1
                              ? `Build ${plural(buildable.length, 'deck')}`
                              : 'Build deck'}
                        </Text>
                      </PressableScale>
                    ) : null}
                  </View>
                );
              }
              case 'confirm': {
                const many = m.built.length > 1 || m.failed.length > 0;
                const firstBuilt = m.built[0];
                return (
                  <View key={m.id} className="gap-3">
                    <AiBubble>
                      {many
                        ? `Done. I made ${plural(m.built.length, `${m.deck.toLowerCase()}`)} with ${m.slides} slides each.${m.failed.length ? ` ${m.failed.length === 1 ? 'One' : m.failed.length} couldn’t be made: ${m.failed.join('; ')}` : ''} Open any of them below.`
                        : m.note
                          ? `Done. I wrote ${article(m.slides)} ${m.slides}-slide ${m.deck.toLowerCase()} for ${firstBuilt?.client.name} from ${plural(m.photos, 'photo')}. ${m.note}`
                          : `Perfect. Making ${article(m.slides)} ${m.slides}-slide ${m.deck.toLowerCase()} for ${firstBuilt?.client.name} from ${plural(m.photos, 'photo')}, in the ${m.template} template.`}
                    </AiBubble>
                    {many
                      ? m.built.map((d) => (
                          <PressableScale
                            key={d.id}
                            onPress={() => router.push({ pathname: '/ready', params: { deck: d.id } })}
                            feedback="select"
                            scaleTo={0.98}
                            accessibilityLabel={`Open ${d.title}, ${d.client.name}, ${d.choice}`}
                            containerStyle={{ marginLeft: 44 }}
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 8, borderRadius: 18, backgroundColor: colors.card, boxShadow: shadow.soft }}
                          >
                            {d.cover ? <Image source={thumb(d.cover)} style={{ width: 64, height: 44, borderRadius: 10 }} contentFit="cover" accessible={false} /> : <View style={{ width: 64, height: 44, borderRadius: 10, backgroundColor: colors.sky }} />}
                            <View style={{ flex: 1 }}>
                              <Text className="font-jk-semibold text-[14px] text-ink" numberOfLines={1}>
                                {d.title}
                              </Text>
                              <Text className="font-jk text-[12px] text-muted" numberOfLines={1}>
                                {d.client.name} · {d.choice}
                              </Text>
                            </View>
                            <ChevronRight size={18} color={colors.muted} strokeWidth={2.2} />
                          </PressableScale>
                        ))
                      : stage === 'done' && firstBuilt && built.length && !typing ? (
                          <PressableScale
                            onPress={() => router.push({ pathname: '/ready', params: { deck: firstBuilt.id } })}
                            accessibilityLabel="Open the deck"
                            containerStyle={{ alignSelf: 'flex-start', marginLeft: 44 }}
                            style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, justifyContent: 'center', backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.edge }}
                          >
                            <Text className="font-jk-semibold text-[14px] text-brand-deep">Open deck</Text>
                          </PressableScale>
                        ) : null}
                  </View>
                );
              }
              default:
                return null;
            }
          })}

          {typing && <TypingBubble />}

          {showSuggestions && (
            <View className="mt-2 gap-2">
              <Text className="font-jk text-[13px] text-muted">Try asking</Text>
              {clients.slice(0, 2).map((c, i) => ({ type: (i === 0 ? 'Portfolio' : 'Proposal') as DeckType, id: c.id, name: c.name })).map((s) => (
                <PressableScale
                  key={s.id}
                  onPress={() => suggest(s.type, s.id)}
                  feedback="select"
                  scaleTo={0.97}
                  accessibilityLabel={`${s.type} for ${s.name}`}
                  containerStyle={{ alignSelf: 'flex-start' }}
                  className="h-10 flex-row items-center rounded-full border-[1.5px] border-[#E1E5FF] bg-card px-4"
                >
                  <Text className="font-jk-semibold text-[14px] text-ink-soft">
                    {s.type} for <Text className="text-brand-deep">@{s.name}</Text>
                  </Text>
                </PressableScale>
              ))}
            </View>
          )}
        </ScrollView>
        </FadeEdges>

        {/* The keyboard covers the home indicator, so its safe-area gap is only needed while it's down. */}
        <View className="gap-2.5 px-4" style={{ paddingBottom: (keyboardShown ? 0 : insets.bottom) + 14 }}>
          {mentionQuery !== null && (
            <MentionSheet
              matches={matches}
              taggedIds={tagged.map((c) => c.id)}
              onToggle={toggleTag}
              onDone={doneTagging}
              max={MAX_TAGS}
              maxListHeight={MENTION_ROW_H * (keyboardShown ? 3.5 : 5.5)}
            />
          )}

          {(question > 0 || stage === 'review') && (
            <View
              className="h-[60px] flex-row items-center gap-3.5 rounded-[22px] border border-white bg-white/75 px-4"
              style={{ boxShadow: shadow.soft }}
            >
              <View className="h-10 w-10 items-center justify-center rounded-full bg-brand-sky">
                <WandSparkles size={19} color={colors.brand} strokeWidth={1.8} />
              </View>
              <View className="flex-1">
                <Text className="font-jk-semibold text-[14px] text-ink">{stage === 'review' ? 'Last step: check the photos' : `Question ${question} of 3`}</Text>
                <Text className="font-jk text-[12px] text-muted">
                  {stage === 'review' ? 'Remove any you don’t like, then build' : question === 1 ? 'Next: how many slides?' : question === 2 ? 'Next: pick a template' : 'Next: check the photos'}
                </Text>
              </View>
              <View className="flex-row gap-1.5">
                {[1, 2, 3].map((n) => (
                  <View key={n} style={{ height: 6, width: 18, borderRadius: 3, backgroundColor: question >= n || stage === 'review' ? colors.brand : colors.edge }} />
                ))}
              </View>
            </View>
          )}

          <Composer
            value={draft}
            onChangeText={setDraft}
            onSend={send}
            tagged={tagged}
            onClearTag={(c) => setTagged((list) => list.filter((t) => t.id !== c.id))}
            focused={focused}
            editable={(stage === 'compose' || stage === 'photos' || stage === 'slides' || stage === 'done') && !typing}
            placeholder={
              stage === 'compose'
                ? tagged.length
                  ? 'Tap @ to add more clients, or send'
                  : undefined
                : stage === 'photos'
                  ? 'Or describe them, e.g. pool and garden'
                  : stage === 'slides'
                    ? `Or type a number (${SLIDES_MIN}–${SLIDES_MAX})`
                    : stage === 'done'
                      ? 'Start another: tap @ to tag clients'
                      : 'Pick an answer above'
            }
            keyboardType={stage === 'slides' ? 'number-pad' : 'default'}
            onTag={stage === 'compose' || stage === 'done' ? tagButton : undefined}
            tagOpen={mentionQuery !== null}
            autoFocus={params.focus === '1'}
            onFocusChange={setFocused}
          />
        </View>
      </KeyboardAvoidingView>
      <AddPhotosSheet
        photos={addingJob ? notInDeck(addingJob) : null}
        clientName={addingJob?.client.name ?? ''}
        onAdd={(photos) => addingJob && addPhotos(addingJob.key, photos)}
        onClose={() => setAddingTo(null)}
      />
    </View>
  );
}
