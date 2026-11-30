// The mascot while the label is being read: Gopi's reference video, frame by frame (see lib/readingTimeline.ts).
// Plain sprite sheets moved by the built-in Animated on the native driver: ONE clock counts frames from the shutter on
// the UI thread, and the frame and each sheet's visibility are computed from it there (graphFrame in readingTimeline),
// so resizing and uploading the photo on the JS thread can't stall him and the ending switches on an exact frame. All
// sheets are decoded ahead of time by ReadingMascotPreload (mounted at app start), so he shows on the first frame after
// the shutter. Decoration only: hidden from screen readers, never takes a tap; Reduce Motion shows one still frame.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, PixelRatio, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  cellOffset, cellTable, CLOCK_FRAMES, CLOCK_OFFSET, endingShownFrame, endingValues, type EndingValues, FRAME_MS, FRAME_SIZE,
  frameAt, IDLE_PERIOD, LEAD_FRAMES, type Outcome, PARTS, PEER_END, planEnding, RELU, ROCK, sheetFrame, type SpriteSheet,
  START_SHEET, STEP, STILL_FRAME, WAITING,
} from '../lib/readingTimeline';
import { mint } from '../theme';
import { characterSize } from './Character';

const SOURCES = [
  require('../../assets/reading/reading-start.webp'),
  require('../../assets/reading/reading-search.webp'),
  require('../../assets/reading/reading-end.webp'),
] as number[];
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
  /** 'pending' while the label is read; then how he ends (planEnding in readingTimeline). */
  outcome: Outcome;
  /** His ending shows (the Aha starts, or he comes to rest puzzled). */
  onEndingShown?: () => void;
  /** He is still: the result sheet may rise now (at once under Reduce Motion). */
  onDone?: () => void;
  bottom: number;
  left: number;
};

type Node = Animated.Value | Animated.AnimatedInterpolation<number> | Animated.AnimatedAddition | Animated.AnimatedSubtraction | Animated.AnimatedMultiplication | Animated.AnimatedModulo;
const add = (a: Node | number, b: Node | number) => Animated.add(a as Animated.Value, b as Animated.Value);
const sub = (a: Node | number, b: Node | number) => Animated.subtract(a as Animated.Value, b as Animated.Value);
const mul = (a: Node | number, b: Node | number) => Animated.multiply(a as Animated.Value, b as Animated.Value);
const table = (x: Node, t: { inputRange: readonly number[]; outputRange: readonly number[] }) =>
  (x as Animated.Value).interpolate({ inputRange: [...t.inputRange], outputRange: [...t.outputRange], extrapolate: 'clamp' });
/** frameIndex in readingTimeline: x - (x mod 1), a whole frame. */
const whole = (x: Node) => sub(x, Animated.modulo(x as Animated.Value, 1));

export function ReadingMascot({ height, outcome, onEndingShown, onDone, bottom, left }: ReadingMascotProps) {
  const reduced = useReduceMotionNow();
  const scale = height / FRAME_SIZE[1];
  const width = FRAME_SIZE[0] * scale;
  // One clock per mount (a new scan mounts a new mascot), in frames, plus the ending's numbers (WAITING: "never").
  const [clock] = useState(() => new Animated.Value(CLOCK_OFFSET));
  const [values] = useState(() => Object.fromEntries(Object.entries(WAITING).map(([k, v]) => [k, new Animated.Value(v)])) as Record<keyof EndingValues, Animated.Value>);
  const [clockStart, setClockStart] = useState<number | null>(null);
  const callbacks = useRef({ onEndingShown, onDone });
  callbacks.current = { onEndingShown, onDone };
  const planned = useRef(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  useEffect(() => {
    if (reduced) return;
    const run = Animated.timing(clock, { toValue: CLOCK_FRAMES + CLOCK_OFFSET, duration: CLOCK_FRAMES * FRAME_MS, easing: Easing.linear, useNativeDriver });
    run.start();
    setClockStart(performance.now());
    return () => run.stop();
  }, [clock, reduced]);

  // The answer: hand the ending to the UI thread LEAD_FRAMES or more ahead of the clock, and time the callbacks off
  // the same clock, so the sheet rises on the frame he comes to rest.
  useEffect(() => {
    if (outcome === 'pending' || planned.current) return;
    if (reduced) {
      planned.current = true;
      callbacks.current.onEndingShown?.();
      callbacks.current.onDone?.();
      return;
    }
    if (clockStart === null) return;
    planned.current = true;
    const plan = planEnding(frameAt(performance.now() - clockStart) + LEAD_FRAMES, outcome);
    const v = endingValues(plan);
    for (const k of Object.keys(v) as (keyof EndingValues)[]) values[k].setValue(v[k]);
    const at = (frame: number) => Math.max(0, clockStart + (frame - CLOCK_OFFSET) * FRAME_MS - performance.now());
    // Kept until unmount (not cleared when this effect re-runs), so a later outcome can't cancel them.
    timers.current.push(
      setTimeout(() => callbacks.current.onEndingShown?.(), at(endingShownFrame(plan))),
      setTimeout(() => callbacks.current.onDone?.(), at(sheetFrame(plan))),
    );
  }, [outcome, clockStart, reduced, values]);

  // graphFrame in readingTimeline, as nodes. Every opacity is exactly 0 or 1: one pose on screen, never two.
  const parts = useMemo(() => {
    const f = whole(clock);
    const d = table(sub(f, PEER_END), RELU);
    const waiting = sub(sub(f, d), table(Animated.modulo(d as Animated.Value, IDLE_PERIOD), ROCK));
    const ended = table(sub(f, values.start), STEP);
    const ending = sub(values.end, table(sub(sub(values.end, values.from), sub(f, values.start)), RELU));
    const frame = whole(add(add(waiting, mul(ended, sub(ending, waiting))), 0.5));
    return PARTS.map(({ sheet, first }) => ({
      on: sub(table(sub(frame, first), STEP), table(sub(frame, first + sheet.frames), STEP)),
      cell: sub(frame, first),
    }));
  }, [clock, values]);

  return (
    <View style={[styles.box, { width, height, bottom, left }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.shadow, { width: width * 0.5, left: width * 0.26, bottom: height * 0.012 }]} />
      {reduced ? (
        <Still sheet={START_SHEET} source={SOURCES[0]} scale={scale} frame={STILL_FRAME} />
      ) : (
        // All mounted from the start (the hidden ones at opacity 0), so every sheet is decoded and on the view.
        PARTS.map(({ sheet }, i) => <Layer key={i} sheet={sheet} source={SOURCES[i]} scale={scale} on={parts[i].on} frame={parts[i].cell} />)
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
 * stay in the image cache) before the first shutter tap. About 36 MB of decoded bitmaps (all 145 video frames, see readingTimeline).
 */
export function ReadingMascotPreload() {
  const { width } = useWindowDimensions();
  const scale = readingMascotHeight(width) / FRAME_SIZE[1];
  return (
    <View style={styles.preload} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
      {PARTS.map(({ sheet }, i) => <Image key={i} source={SOURCES[i]} resizeMethod="scale" fadeDuration={0} style={sheetStyle(sheet, scale)} />)}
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
