import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Image, PixelRatio, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { CharacterView, type Mood, moodForVerdict } from '../components/Character';
import { CrystalBurst } from '../components/CrystalSwarm';
import { Header, ProfileButton, Scrims, type Sheet } from '../components/Chrome';
import { Glass } from '../components/Glass';
import { ReadingMascot, readingMascotHeight } from '../components/ReadingMascot';
import { GlossaryCard, type Pick } from '../components/GlossaryCard';
import { SmallMascot, useSmallMascotClearance } from '../components/SmallMascot';
import { ResultSheet, VerdictContent } from '../components/VerdictPanel';
import { colors, fonts, mint } from '../theme';
import { MintSlab, useCrystalReducedMotion, useReducedMotionSetting } from '../components/CrystalVerdict';
import { nextStatusAt, outcomeOf, type Outcome, readingStatus, statusLines } from '../lib/readingTimeline';
import type { ScanResult } from '../types';

const CUBE = 130;
/** After the sheet starts to rise, the reading mascot stays until the sheet has covered him. */
const MASCOT_LINGER_MS = 450;
/** If the mascot never reports back (it always does), the answer shows anyway this long after it arrived. */
const HANDOFF_FALLBACK_MS = 12_000;
/** If the photo hasn't drawn by then, show the reading screen anyway (the camera closes under it). */
const PHOTO_WAIT_MS = 1500;
const PERCH = 22; // how far the cube's feet sink below the sheet's top edge
/** The mint wash and the dark top band fade in over the frozen photo, so the screen doesn't brighten in one frame. */
const WASH_FADE_MS = 220;
/**
 * The pill keeps one width for every short status line, so it doesn't jump wider when the words change (Gopi's video,
 * 8.87 s): room for the widest, "Checking for added sugars" (206 pt in Newsreader Medium Italic 19), plus the spinner
 * (20), its margin (12), the padding (2 x 22) and slack for the italic overhang.
 */
const PILL_TEXT_WIDTH = 222;
const PILL_CHROME = 20 + 12 + 44;

export type ScanState =
  | { status: 'reading' }
  | { status: 'done'; result: ScanResult; listsPending?: boolean; retryLists?: () => void }
  | { status: 'error'; message: string };

type Props = {
  /** null from the shutter tap until the camera hands over the photo: only the mascot shows, over the live camera. */
  photoUri: string | null;
  /** performance.now() at the shutter tap: the mascot and the status line count from here. */
  startedAt: number;
  /** The frozen photo has drawn, so the live camera under this screen can close. */
  onPhotoShown?: () => void;
  state: ScanState;
  onScanAnother: () => void;
  onOpenSheet: (sheet: Sheet) => void;
  /** Gentle mode: for BAD, the character shows its calm reaction instead of crying. */
  gentle?: boolean;
  tagline?: string;
};

/**
 * Mounted at the shutter tap, so the mascot (ReadingMascot) starts searching at once, over the live camera while the
 * photo is taken. Then the captured photo is frozen full screen and a light band sweeps it. He plays the reference video
 * through (lifts the glass, walks, stops and peers); the answer picks the end: the "Aha!" (a verdict) or he rests
 * there, puzzled (No verdict or any error). The result sheet rises once he is still.
 */
export function ResultScreen({ photoUri, startedAt, onPhotoShown, state: incoming, onScanAnother, onOpenSheet, gentle, tagline }: Props) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotionSetting();
  const { state, outcome, endingShown, mascotOn, onEndingShown, onDone } = useReadingHandoff(incoming);
  const [photoShown, setPhotoShown] = useState(false);
  const showPhoto = () => setPhotoShown(true);
  const onShown = useRef(onPhotoShown);
  onShown.current = onPhotoShown;
  useEffect(() => {
    if (photoShown) onShown.current?.();
  }, [photoShown]);
  useEffect(() => {
    if (!photoUri) return;
    const timer = setTimeout(() => setPhotoShown(true), PHOTO_WAIT_MS);
    return () => clearTimeout(timer);
  }, [photoUri]);
  const window = useWindowDimensions();
  const [headerBottom, setHeaderBottom] = useState(insets.top + 60);
  const [sheetHeight, setSheetHeight] = useState(0);
  const [pick, setPick] = useState<Pick>(null);
  const mascotClearance = useSmallMascotClearance();
  // The sheet runs to the bottom edge; this keeps the button and footer clear of the home indicator.
  const sheetInset = Math.max(insets.bottom, 8);
  // Leave room above the sheet for the header and the perched cube.
  const sheetMax = window.height - headerBottom - CUBE + PERCH - 8;
  const doneMood = (verdict: keyof typeof moodForVerdict): Mood => (gentle && verdict === 'BAD' ? 'okay' : moodForVerdict[verdict]);

  // Where the sheet rests, for the verdict burst (web): the crystals leave its edge and stay outside it.
  const sheetRect = sheetHeight > 0 ? { x: 0, y: window.height - sheetHeight, width: window.width, height: sheetHeight } : null;

  const action = { label: state.status === 'done' ? 'Scan another' : 'Try again', onPress: onScanAnother };
  const reading = state.status === 'reading';
  const fade = useFadeOut(reading && !endingShown, reduced === true);

  return (
    <View style={styles.fill}>
      {/* Invisible until it has drawn, then shown at once; its wash fades in over it (Wash). */}
      {photoUri && <Image source={{ uri: photoUri }} style={[StyleSheet.absoluteFill, !photoShown && styles.hidden]} resizeMode="cover" fadeDuration={0} onLoad={showPhoto} onError={showPhoto} />}
      {photoShown && <Wash reduced={reduced === true} />}
      {reading && photoShown && (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: fade }]}>
          <Shimmer height={window.height} />
        </Animated.View>
      )}
      {/* Only once a verdict is on screen: nothing is drawn while the label is being read, or for "No verdict". */}
      {state.status === 'done' && <CrystalBurst verdict={state.result.verdict} sheet={sheetRect} skip={state.listsPending} />}

      <SafeAreaView style={[styles.fill, !photoShown && styles.hidden]} edges={['top']} pointerEvents={photoShown ? 'box-none' : 'none'}>
        <View onLayout={(e) => setHeaderBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}>
          <Header
            tagline={tagline}
            brand={false}
            start={mascotClearance}
            right={<ProfileButton tone="mint" onOpen={onOpenSheet} />}
          />
        </View>
      </SafeAreaView>

      {reading && photoShown && (
        <Animated.View style={[styles.pillSlot, { opacity: fade }]} pointerEvents="none">
          <Glass style={[styles.pill, { width: Math.min(window.width - 40, PILL_CHROME + PILL_TEXT_WIDTH * PixelRatio.getFontScale()) }]}>
            <ActivityIndicator size="small" color="#FFFFFF" />
            <StatusLine startedAt={startedAt} still={reduced === true} />
          </Glass>
        </Animated.View>
      )}
      {mascotOn && (
        <ReadingMascot
          height={readingMascotHeight(window.width)}
          outcome={outcome}
          onEndingShown={onEndingShown}
          onDone={onDone}
          bottom={insets.bottom + 40}
          left={4}
        />
      )}

      {!reading && (
        <>
          {/* Siblings in one fragment: their keys must differ, or React warns about duplicate keys. Keyed by status so
              the sheet slides up and the cube hops in again when the result changes between a verdict and No verdict. */}
          <ResultSheet key={`sheet-${state.status}`} action={action} footer={<Text style={styles.footer}>Not medical advice · Doesn't check allergens</Text>} maxHeight={sheetMax} bottomInset={sheetInset} onHeight={setSheetHeight}>
            {state.status === 'done' ? (
              <VerdictContent result={state.result} listsPending={state.listsPending} onRetryLists={state.retryLists} onPick={setPick} />
            ) : (
              <>
                <View style={styles.errorHero}>
                  <Text style={styles.errorTitle}>No verdict</Text>
                  <MintSlab verdict={null} />
                </View>
                <View style={styles.errorRule} />
                <Text style={styles.errorText}>{state.message}</Text>
              </>
            )}
          </ResultSheet>
          {sheetHeight > 0 && (
            <HopCube
              key={`cube-${state.status}`}
              mood={state.status === 'done' ? doneMood(state.result.verdict) : 'okay'}
              bottom={sheetHeight - PERCH}
              right={10}
            />
          )}
        </>
      )}

      {photoShown && <SmallMascot still />}
      <GlossaryCard pick={pick} onClose={() => setPick(null)} />
    </View>
  );
}

// Result 6: 350 ms after the sheet starts to rise, the cube hops in from the left in two arcs (80 pt, then
// 60 pt high) and lands on the sheet's top edge with a small settle; a ground shadow slides along the edge,
// shrinking while the cube is in the air. One value drives it all, on the native driver.
const HOP = { delay: 350, duration: 900, from: -240 };
// One arc as 9 heights (take-off to landing); the second arc drops its take-off, which is the first's landing.
const arc = (height: number) => Array.from({ length: 9 }, (_, i) => -height * Math.sin((Math.PI * i) / 8));
const HOP_IN = [0, ...[...Array(8).keys()].map((i) => (0.44 * (i + 1)) / 8), ...[...Array(8).keys()].map((i) => 0.44 + (0.4 * (i + 1)) / 8), 0.92, 1];
const HOP_Y = [...arc(80), ...arc(60).slice(1), -6, 0];
const HOP_X = HOP_IN.map((p) => (p >= 0.84 ? 0 : HOP.from + (-HOP.from * p) / 0.84));

/** The reaction cube on the sheet edge. Hops in once (Reduce Motion: it's simply there), then plays its mood. */
function HopCube({ mood, bottom, right }: { mood: Mood; bottom: number; right: number }) {
  const reduced = useReducedMotionSetting();
  const hop = useRef(new Animated.Value(0)).current;
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    if (reduced === null) return;
    if (reduced) { hop.setValue(1); setLanded(true); return; }
    const anim = Animated.sequence([
      Animated.delay(HOP.delay),
      Animated.timing(hop, { toValue: 1, duration: HOP.duration, easing: Easing.linear, useNativeDriver: true }),
    ]);
    anim.start(({ finished }) => finished && setLanded(true));
    return () => anim.stop();
  }, [hop, reduced]);
  const translateX = hop.interpolate({ inputRange: HOP_IN, outputRange: HOP_X });
  const translateY = hop.interpolate({ inputRange: HOP_IN, outputRange: HOP_Y });
  const opacity = hop.interpolate({ inputRange: [0, 0.05, 1], outputRange: [0, 1, 1] });
  // Shadow: smallest at the top of each arc, full on each landing.
  const lift = hop.interpolate({ inputRange: HOP_IN, outputRange: HOP_Y.map((y) => 1 + y / 160) });
  return (
    <View style={[styles.cube, { bottom, right }]} pointerEvents="none">
      {!landed && (
        <Animated.View style={[styles.groundShadow, { opacity: Animated.multiply(opacity, lift), transform: [{ translateX }, { scaleX: lift }] }]} />
      )}
      <Animated.View style={{ opacity, transform: [{ translateX }, { translateY }] }}>
        <CharacterView mood={mood} size={CUBE} motion={landed && !reduced ? 'full' : 'still'} shadow={landed} skipEnter />
      </Animated.View>
    </View>
  );
}

/**
 * Holds the reading screen after the answer arrives until the mascot has finished his story and come to rest (the
 * Aha played, or resting puzzled on "No verdict"): ReadingMascot times it off its own clock and calls onDone, so the
 * sheet never covers him mid-motion. `outcome` tells him how to end; later updates (the lists arriving) pass straight
 * through. Reduce Motion: he calls back at once, so the answer shows at once, as before.
 */
function useReadingHandoff(incoming: ScanState) {
  const [state, setState] = useState<ScanState>(incoming);
  const [outcome, setOutcome] = useState<Outcome>('pending');
  const [endingShown, setEndingShown] = useState(false);
  const [mascotOn, setMascotOn] = useState(incoming.status === 'reading');
  const latest = useRef(incoming);
  latest.current = incoming;
  const shownRef = useRef(state);
  shownRef.current = state;

  useEffect(() => {
    if (incoming.status === 'reading' || shownRef.current.status !== 'reading') {
      setState(incoming);
      return;
    }
    // The first answer decides the ending; the screen turns to whatever the latest answer is when he is done.
    setOutcome((o) => (o === 'pending' ? outcomeOf(incoming) : o));
  }, [incoming]);

  const answered = outcome !== 'pending';
  const onDone = useCallback(() => setState((s) => (s.status === 'reading' ? latest.current : s)), []);
  const onEndingShown = useCallback(() => setEndingShown(true), []);
  useEffect(() => {
    if (!answered) return;
    const timer = setTimeout(onDone, HANDOFF_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [answered, onDone]);

  // The mascot stays a moment after the sheet starts to rise, so the sheet covers him instead of him vanishing.
  useEffect(() => {
    if (state.status === 'reading') return;
    setEndingShown(true);
    const timer = setTimeout(() => setMascotOn(false), MASCOT_LINGER_MS);
    return () => clearTimeout(timer);
  }, [state.status]);

  return { state, outcome, endingShown, mascotOn, onEndingShown, onDone };
}

/** 1 while `on`, then fades to 0 (the pill and the light band, as the mascot starts his ending). */
function useFadeOut(on: boolean, reduced: boolean) {
  const v = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (on) return;
    if (reduced) { v.setValue(0); return; }
    const anim = Animated.timing(v, { toValue: 0, duration: 200, easing: Easing.out(Easing.quad), useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [on, reduced, v]);
  return v;
}

/** The pill's words, stepping on a timer (the model reports no progress, so they never say how far along). */
function StatusLine({ startedAt, still }: { startedAt: number; still: boolean }) {
  const [text, setText] = useState(() => readingStatus(performance.now() - startedAt));
  const opacity = useRef(new Animated.Value(1)).current;
  // The first words are there in the pill's first frame (no empty pill); only later changes fade in.
  const firstRun = useRef(true);
  useEffect(() => {
    const next = nextStatusAt(performance.now() - startedAt);
    if (next === null) return;
    const timer = setTimeout(() => setText(readingStatus(next)), Math.max(0, startedAt + next - performance.now()));
    return () => clearTimeout(timer);
  }, [text, startedAt]);
  useEffect(() => {
    const first = firstRun.current;
    firstRun.current = false;
    if (still || first) { opacity.setValue(1); return; }
    opacity.setValue(0);
    const anim = Animated.timing(opacity, { toValue: 1, duration: 250, easing: Easing.out(Easing.quad), useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [text, still, opacity]);
  // One line for the short steps: Android measured "Reading the label" a little narrower than it drew it (the italic
  // overhang), wrapped "label" onto a hidden second line and showed "Reading the" (Gopi's video, 7.7-8.9 s).
  return (
    <Animated.Text style={[styles.pillText, { opacity }]} numberOfLines={statusLines(text)} textBreakStrategy="simple">
      {text}
    </Animated.Text>
  );
}

/**
 * The mint wash and dark top band over the frozen photo. The photo itself shows at once; the wash fades in over it
 * (WASH_FADE_MS), so the screen brightens smoothly from the live camera instead of jumping (Gopi's video: mean
 * brightness 115 to 165 in one frame).
 */
function Wash({ reduced }: { reduced: boolean }) {
  const opacity = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) { opacity.setValue(1); return; }
    const anim = Animated.timing(opacity, { toValue: 1, duration: WASH_FADE_MS, easing: Easing.out(Easing.quad), useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [opacity, reduced]);
  // It starts from the camera screen's own scrims (dark top, mint bottom), so the first photo frame looks like the
  // last camera frame, and turns into the result wash.
  return (
    <>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: Animated.subtract(1, opacity) }]}>
        <Scrims bottom="mint" />
      </Animated.View>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity }]}>
        <LinearGradient pointerEvents="none" colors={[mint.paperClear, mint.photoFadeMid, mint.photoFadeEnd]} locations={[0, .3, 1]} style={StyleSheet.absoluteFill} />
        <Scrims topHeight="22%" bottom="none" />
      </Animated.View>
    </>
  );
}

/** A soft band of light sweeping down the frozen photo, like the label is being read. */
function Shimmer({ height }: { height: number }) {
  const y = useRef(new Animated.Value(0)).current;
  const reduced = useCrystalReducedMotion();
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(Animated.timing(y, { toValue: 1, duration: 1800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [y, reduced]);
  const translateY = y.interpolate({ inputRange: [0, 1], outputRange: [-160, height] });
  return (
    <Animated.View pointerEvents="none" style={[styles.shimmer, { transform: [{ translateY }] }]}>
      <LinearGradient
        colors={['rgba(243,241,236,0)', 'rgba(243,241,236,0.22)', 'rgba(255,255,255,0.55)', 'rgba(243,241,236,0.22)', 'rgba(243,241,236,0)']}
        style={StyleSheet.absoluteFill}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: 'transparent' },
  // The header stays laid out (the sheet's height limit needs it) but hidden until the photo shows.
  hidden: { opacity: 0 },
  shimmer: { position: 'absolute', left: 0, right: 0, top: 0, height: 160 },
  pillSlot: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', paddingBottom: 60 },
  // minHeight (was height): the long-wait line wraps onto a second line.
  // A margin, not `gap`: on Android the text was measured without the gap and then laid out 12 pt narrower, so
  // "Reading the label" wrapped and its second line was clipped to "Reading the" (Gopi's video, 8.68-9.83 s).
  pill: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 22, paddingVertical: 15, minHeight: 54, borderRadius: 27 },
  pillText: { flexShrink: 1, marginLeft: 12, paddingRight: 4, fontFamily: fonts.serifMedium, fontSize: 19, lineHeight: 24, color: colors.text },
  errorTitle: { flexShrink: 1, fontFamily: fonts.black, fontSize: 42, lineHeight: 48, color: mint.ink, letterSpacing: -1.5 },
  errorHero: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  errorRule: { height: 1, backgroundColor: mint.ink, marginTop: 16, marginBottom: 10 },
  errorText: { fontFamily: fonts.serif, fontSize: 21, lineHeight: 28, color: mint.ink },
  cube: { position: 'absolute', width: CUBE, height: CUBE },
  groundShadow: { position: 'absolute', width: CUBE * 0.5, left: CUBE * 0.25, bottom: CUBE * 0.02, height: 10, borderRadius: 5, backgroundColor: mint.cubeShadow },
  footer: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 17, color: mint.muted, textAlign: 'center', paddingVertical: 14, paddingHorizontal: 12 },
});
