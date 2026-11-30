// The mascot while the label is being read, from Gopi's reference video (see lib/readingTimeline.ts for the frames).
// Plain sprite sheets moved by the built-in Animated on the native driver: once started, every frame is stepped on
// the UI thread, so resizing and uploading the photo on the JS thread can't stall him. Both sheets are decoded ahead
// of time by ReadingMascotPreload (mounted at app start), so he shows on the first frame after the shutter.
// Decoration only: hidden from screen readers, never takes a tap; Reduce Motion shows one still frame.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, PixelRatio, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  AHA_FRAMES, AHA_SHEET, cellOffset, cellTable, FRAME_MS, FRAME_SIZE, INTRO_FRAMES, LOOP_FRAMES, lowerFrom, type Outcome,
  SEARCH_SHEET, type SpriteSheet, STILL_FRAME, WALK_SHIFT,
} from '../lib/readingTimeline';
import { mint } from '../theme';
import { characterSize } from './Character';

const SEARCH = require('../../assets/reading/reading-search.webp');
const AHA = require('../../assets/reading/reading-aha.webp');
const useNativeDriver = Platform.OS !== 'web';
// The gentle exit starts just under the next whole frame, so its first whole frame is `from`.
const EDGE = 1e-6;
const snap = (v: number) => PixelRatio.roundToNearestPixel(v);

/** Same size on every screen as the old cube box, a little taller for his raised arm in the Aha. */
export const readingMascotHeight = (screenWidth: number) => characterSize(screenWidth) * 1.094;

// Read once at start-up, so the first frame after the shutter already knows (the hook in CrystalVerdict answers a
// moment later, which would hold the animation back).
let reduceMotion: boolean | null = null;
AccessibilityInfo.isReduceMotionEnabled().then((v) => (reduceMotion = v)).catch(() => {});
AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => (reduceMotion = v));
function useReduceMotionNow() {
  const [reduced, setReduced] = useState(reduceMotion === true);
  useEffect(() => {
    if (reduceMotion !== null) setReduced(reduceMotion);
    else AccessibilityInfo.isReduceMotionEnabled().then(setReduced).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => sub.remove();
  }, []);
  return reduced;
}

export type ReadingMascotProps = {
  /** Height in points; the width follows the frames' shape (270 x 340). */
  height: number;
  /** performance.now() at the shutter. */
  startedAt: number;
  /** performance.now() when the ending starts (see exitAt in readingTimeline), or null while waiting. */
  exitAt: number | null;
  outcome: Outcome;
  bottom: number;
  left: number;
};

export function ReadingMascot({ height, startedAt, exitAt, outcome, bottom, left }: ReadingMascotProps) {
  const reduced = useReduceMotionNow();
  const scale = height / FRAME_SIZE[1];
  const width = FRAME_SIZE[0] * scale;
  // One set of clocks per mount (a new scan mounts a new mascot), all in frames.
  const [clock] = useState(() => ({
    intro: new Animated.Value(0),
    walk: new Animated.Value(0),
    aha: new Animated.Value(0),
    lower: new Animated.Value(0),
    // 0, then 1 the moment the ending starts (a cut, never a dissolve); the search layer hides by the same amount.
    showAha: new Animated.Value(0),
    showLower: new Animated.Value(0),
  }));
  const ending = useRef<Outcome>('pending');

  // The intro and the walk start together; the walk is shifted so it's on its first frame as the intro ends.
  useEffect(() => {
    if (reduced) return;
    const intro = Animated.timing(clock.intro, { toValue: INTRO_FRAMES, duration: INTRO_FRAMES * FRAME_MS, easing: Easing.linear, useNativeDriver });
    const walk = Animated.loop(Animated.timing(clock.walk, { toValue: LOOP_FRAMES, duration: LOOP_FRAMES * FRAME_MS, easing: Easing.linear, useNativeDriver }));
    intro.start();
    walk.start();
    return () => {
      intro.stop();
      walk.stop();
    };
  }, [clock, reduced]);

  // The ending, once: the Aha for a verdict, the glass lowered for anything else.
  useEffect(() => {
    if (reduced || outcome === 'pending' || exitAt === null || ending.current !== 'pending') return;
    const wait = Math.max(0, exitAt - performance.now());
    let anim: Animated.CompositeAnimation | null = null;
    const timer = setTimeout(() => {
      ending.current = outcome;
      // A zero-length timing, so the cut is applied on the UI thread in the same frame the ending's clock starts.
      const cut = (v: Animated.Value) => Animated.timing(v, { toValue: 1, duration: 0, useNativeDriver });
      if (outcome === 'result') {
        anim = Animated.parallel([cut(clock.showAha), Animated.timing(clock.aha, { toValue: AHA_FRAMES, duration: AHA_FRAMES * FRAME_MS, easing: Easing.linear, useNativeDriver })]);
      } else {
        const from = lowerFrom(exitAt - startedAt);
        clock.lower.setValue(from + 1 - EDGE);
        anim = Animated.parallel([cut(clock.showLower), Animated.timing(clock.lower, { toValue: 0, duration: (from + 1) * FRAME_MS, easing: Easing.linear, useNativeDriver })]);
      }
      anim.start();
    }, wait);
    return () => {
      clearTimeout(timer);
      anim?.stop();
    };
  }, [clock, reduced, outcome, exitAt, startedAt]);

  const layers = useMemo(() => {
    // Search-sheet frame (searchIndex in readingTimeline): the intro, then (once it reaches the end) the shifted walk,
    // all in whole frames.
    const intro = whole(clock.intro);
    const done = intro.interpolate({ inputRange: [INTRO_FRAMES - 1, INTRO_FRAMES], outputRange: [0, 1], extrapolate: 'clamp' });
    const phase = Animated.modulo(Animated.add(whole(clock.walk), WALK_SHIFT), LOOP_FRAMES);
    const search = Animated.add(intro, Animated.multiply(done, Animated.subtract(Animated.add(phase, INTRO_FRAMES), intro)));
    const searchOpacity = Animated.subtract(1, Animated.add(clock.showAha, clock.showLower));
    return { search, searchOpacity };
  }, [clock]);

  return (
    <View style={[styles.box, { width, height, bottom, left }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.shadow, { width: width * 0.5, left: width * 0.26, bottom: height * 0.012 }]} />
      {reduced ? (
        <Still sheet={SEARCH_SHEET} source={SEARCH} scale={scale} frame={STILL_FRAME} />
      ) : (
        <>
          <Layer sheet={SEARCH_SHEET} source={SEARCH} scale={scale} frame={layers.search} opacity={layers.searchOpacity} />
          {/* Mounted from the start (invisible) so the ending's first frame is already decoded and on the view. */}
          <Layer sheet={AHA_SHEET} source={AHA} scale={scale} frame={clock.aha} opacity={clock.showAha} />
          <Layer sheet={SEARCH_SHEET} source={SEARCH} scale={scale} frame={clock.lower} opacity={clock.showLower} frames={INTRO_FRAMES} />
        </>
      )}
    </View>
  );
}

/** frameIndex (readingTimeline) as an Animated node: x - (x mod 1), a whole frame. */
function whole(x: Animated.Value | Animated.AnimatedInterpolation<number>) {
  return Animated.subtract(x, Animated.modulo(x, 1)) as unknown as Animated.Value;
}

type Clock = Animated.Value | Animated.AnimatedAddition;
type LayerProps = { sheet: SpriteSheet; source: number; scale: number; opacity: Clock | Animated.AnimatedSubtraction; frame: Clock; frames?: number };

/**
 * A window onto one cell of a sprite sheet; the sheet jumps behind it in whole cells. The clock is cut to whole frames
 * and looked up at integer points, so the sheet only ever stands exactly on a cell, snapped to device pixels.
 */
function Layer({ sheet, source, scale, frame, opacity, frames }: LayerProps) {
  const [x, y] = useMemo(() => {
    // AnimatedAddition and Animated.Value interpolate the same way; their typings just differ.
    const f = whole(frame as Animated.Value);
    return [f.interpolate(cellTable(sheet, 'x', scale, frames, snap)), f.interpolate(cellTable(sheet, 'y', scale, frames, snap))];
  }, [frame, sheet, scale, frames]);
  return (
    <Animated.View style={[styles.window, windowStyle(sheet, scale), { opacity }]}>
      <Animated.Image source={source} resizeMethod="scale" fadeDuration={0} style={[sheetStyle(sheet, scale), { transform: [{ translateX: x }, { translateY: y }] }]} />
    </Animated.View>
  );
}

function Still({ sheet, source, scale, frame }: { sheet: SpriteSheet; source: number; scale: number; frame: number }) {
  const { x, y } = cellOffset(sheet, frame);
  return (
    <View style={[styles.window, windowStyle(sheet, scale)]}>
      <Image source={source} resizeMethod="scale" fadeDuration={0} style={[sheetStyle(sheet, scale), { transform: [{ translateX: snap(x * scale) }, { translateY: snap(y * scale) }] }]} />
    </View>
  );
}

// Window edges on whole device pixels too, so its clip never shaves or shows a sliver of a neighbouring cell.
const windowStyle = ({ box }: SpriteSheet, s: number) => {
  const left = snap(box[0] * s);
  const top = snap(box[1] * s);
  return { left, top, width: snap(box[2] * s) - left, height: snap(box[3] * s) - top };
};
const sheetStyle = ({ size }: SpriteSheet, s: number) => ({ width: size[0] * s, height: size[1] * s });

/**
 * Both sheets at the size the mascot draws them, invisible. Mounted from app start so they are fetched and decoded
 * (and stay in the image cache) before the first shutter tap. About 13.6 MB of decoded bitmaps.
 */
export function ReadingMascotPreload() {
  const { width } = useWindowDimensions();
  const scale = readingMascotHeight(width) / FRAME_SIZE[1];
  return (
    <View style={styles.preload} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
      <Image source={SEARCH} resizeMethod="scale" fadeDuration={0} style={sheetStyle(SEARCH_SHEET, scale)} />
      <Image source={AHA} resizeMethod="scale" fadeDuration={0} style={sheetStyle(AHA_SHEET, scale)} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { position: 'absolute' },
  window: { position: 'absolute', overflow: 'hidden' },
  preload: { position: 'absolute', left: 0, top: 0, width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  // Soft contact shadow under the shoes, like the Character's.
  shadow: { position: 'absolute', height: 10, borderRadius: 5, backgroundColor: mint.shadowStrong, boxShadow: `0px 0px 8px 2px ${mint.shadowStrong}` },
});
