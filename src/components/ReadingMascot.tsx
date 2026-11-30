// The mascot while the label is being read, from Gopi's reference video at 24 fps (see lib/readingTimeline.ts).
// Plain sprite sheets moved by the built-in Animated on the native driver: ONE clock counts frames from the shutter on
// the UI thread, and every layer's frame and visibility is computed from it there (graphFrame in readingTimeline), so
// resizing and uploading the photo on the JS thread can't stall him and the ending switches on an exact frame. All
// sheets are decoded ahead of time by ReadingMascotPreload (mounted at app start), so he shows on the first frame after
// the shutter. Decoration only: hidden from screen readers, never takes a tap; Reduce Motion shows one still frame.
import { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, PixelRatio, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  AHA_BRIDGE_SHEET, AHA_SHEET, cellOffset, cellTable, CLOCK_FRAMES, type EndingPlan, endingValues, type EndingValues,
  EXIT_BRIDGE_SHEET, FRAME_MS, FRAME_SIZE, INTRO_SHEET, LEAD_FRAMES, LOOP_FRAMES, planEnding, type SpriteSheet,
  STILL_FRAME, WAITING, WALK_SHEET, WALK_START,
} from '../lib/readingTimeline';
import { mint } from '../theme';
import { characterSize } from './Character';

const INTRO = require('../../assets/reading/reading-intro.webp');
const WALK = require('../../assets/reading/reading-walk.webp');
const AHA = require('../../assets/reading/reading-aha.webp');
const EXIT_BRIDGE = require('../../assets/reading/reading-exit-bridge.webp');
const AHA_BRIDGE = require('../../assets/reading/reading-aha-bridge.webp');
const SOURCES: [SpriteSheet, number][] = [[INTRO_SHEET, INTRO], [WALK_SHEET, WALK], [AHA_SHEET, AHA], [EXIT_BRIDGE_SHEET, EXIT_BRIDGE], [AHA_BRIDGE_SHEET, AHA_BRIDGE]];
const useNativeDriver = Platform.OS !== 'web';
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
  /** How he leaves (planEnding in readingTimeline, in frames from the shutter), or null while waiting. */
  ending: EndingPlan | null;
  bottom: number;
  left: number;
};

type Node = Animated.Value | Animated.AnimatedInterpolation<number> | Animated.AnimatedAddition | Animated.AnimatedSubtraction | Animated.AnimatedMultiplication | Animated.AnimatedModulo;
const add = (a: Node | number, b: Node | number) => Animated.add(a as Animated.Value, b as Animated.Value);
const sub = (a: Node | number, b: Node | number) => Animated.subtract(a as Animated.Value, b as Animated.Value);
const mul = (a: Node | number, b: Node | number) => Animated.multiply(a as Animated.Value, b as Animated.Value);
/** step in readingTimeline: 0 before 0, 1 from 0 on, for a whole number (exact at integer points, never in between). */
const step = (x: Node) => (x as Animated.Value).interpolate({ inputRange: [-1, 0], outputRange: [0, 1], extrapolate: 'clamp' });
/** frameIndex in readingTimeline: x - (x mod 1), a whole frame. */
const whole = (x: Node) => sub(x, Animated.modulo(x as Animated.Value, 1));

export function ReadingMascot({ height, ending, bottom, left }: ReadingMascotProps) {
  const reduced = useReduceMotionNow();
  const scale = height / FRAME_SIZE[1];
  const width = FRAME_SIZE[0] * scale;
  // One clock per mount (a new scan mounts a new mascot), in frames, plus the ending's numbers (WAITING: "never").
  const [clock] = useState(() => new Animated.Value(0));
  const [values] = useState(() => Object.fromEntries(Object.entries(WAITING).map(([k, v]) => [k, new Animated.Value(v)])) as Record<keyof EndingValues, Animated.Value>);
  const [clockStart, setClockStart] = useState<number | null>(null);

  useEffect(() => {
    if (reduced) return;
    const run = Animated.timing(clock, { toValue: CLOCK_FRAMES, duration: CLOCK_FRAMES * FRAME_MS, easing: Easing.linear, useNativeDriver });
    run.start();
    setClockStart(performance.now());
    return () => run.stop();
  }, [clock, reduced]);

  // Hand the ending to the UI thread, LEAD_FRAMES or more ahead of the clock. If the plan (made from the shutter time)
  // is already too close for this clock (it started a moment after the shutter), the same rule picks a later frame.
  useEffect(() => {
    if (reduced || !ending || clockStart === null) return;
    const now = Math.floor((performance.now() - clockStart) / FRAME_MS);
    const plan = ending.start >= now + LEAD_FRAMES ? ending : planEnding(now + LEAD_FRAMES, ending.outcome);
    const v = endingValues(plan);
    for (const k of Object.keys(v) as (keyof EndingValues)[]) values[k].setValue(v[k]);
  }, [ending, clockStart, reduced, values]);

  // graphFrame in readingTimeline, as nodes. Every opacity is exactly 0 or 1: one pose on screen, never two.
  const g = useMemo(() => {
    const f = whole(clock);
    const ended = step(sub(f, values.start));
    const walking = step(sub(f, WALK_START));
    const lowering = step(sub(f, values.lowerAt));
    const ahaOn = step(sub(f, values.ahaAt));
    const bridgeFrame = add(values.bridge, sub(f, values.start));
    return {
      intro: { on: add(mul(sub(1, walking), sub(1, ended)), lowering), frame: add(f, mul(ended, sub(values.lower, mul(f, 2)))) },
      // (f - WALK_START) mod LOOP_FRAMES on a value that is never negative (the C++ backend's fmod keeps the sign).
      walk: { on: mul(walking, sub(1, ended)), frame: Animated.modulo(add(f, LOOP_FRAMES - WALK_START) as Animated.Value, LOOP_FRAMES) },
      exitBridge: { on: sub(step(sub(f, values.exitBridge)), lowering), frame: bridgeFrame },
      ahaBridge: { on: sub(step(sub(f, values.ahaBridge)), ahaOn), frame: bridgeFrame },
      aha: { on: ahaOn, frame: sub(f, values.ahaAt) },
    };
  }, [clock, values]);

  return (
    <View style={[styles.box, { width, height, bottom, left }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.shadow, { width: width * 0.5, left: width * 0.26, bottom: height * 0.012 }]} />
      {reduced ? (
        <Still sheet={WALK_SHEET} source={WALK} scale={scale} frame={STILL_FRAME} />
      ) : (
        <>
          {/* All mounted from the start (the hidden ones at opacity 0), so every layer is decoded and on the view. */}
          <Layer sheet={INTRO_SHEET} source={INTRO} scale={scale} {...g.intro} />
          <Layer sheet={WALK_SHEET} source={WALK} scale={scale} {...g.walk} />
          <Layer sheet={EXIT_BRIDGE_SHEET} source={EXIT_BRIDGE} scale={scale} {...g.exitBridge} />
          <Layer sheet={AHA_BRIDGE_SHEET} source={AHA_BRIDGE} scale={scale} {...g.ahaBridge} />
          <Layer sheet={AHA_SHEET} source={AHA} scale={scale} {...g.aha} />
        </>
      )}
    </View>
  );
}

type LayerProps = { sheet: SpriteSheet; source: number; scale: number; on: Node; frame: Node };

/**
 * A window onto one cell of a sprite sheet; the sheet jumps behind it in whole cells. The frame is a whole number
 * looked up at integer points, so the sheet only ever stands exactly on a cell, snapped to device pixels.
 */
function Layer({ sheet, source, scale, on, frame }: LayerProps) {
  const [x, y] = useMemo(() => {
    const f = frame as Animated.Value;
    return [f.interpolate(cellTable(sheet, 'x', scale, sheet.frames, snap)), f.interpolate(cellTable(sheet, 'y', scale, sheet.frames, snap))];
  }, [frame, sheet, scale]);
  return (
    <Animated.View style={[styles.window, windowStyle(sheet, scale), { opacity: on as Animated.Value }]}>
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
 * Every sheet at the size the mascot draws it, invisible. Mounted from app start so they are fetched and decoded (and
 * stay in the image cache) before the first shutter tap. About 38 MB of decoded bitmaps (24 fps, see readingTimeline).
 */
export function ReadingMascotPreload() {
  const { width } = useWindowDimensions();
  const scale = readingMascotHeight(width) / FRAME_SIZE[1];
  return (
    <View style={styles.preload} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
      {SOURCES.map(([sheet, source], i) => <Image key={i} source={source} resizeMethod="scale" fadeDuration={0} style={sheetStyle(sheet, scale)} />)}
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
