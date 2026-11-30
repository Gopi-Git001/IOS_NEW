// The "Reading the label" mascot: which frame of Gopi's reference video shows when, where each frame sits in the sprite
// sheets, and when the result sheet may rise. Pure maths, so it's unit-tested (readingTimeline.test.ts) and
// ReadingMascot.tsx only wires it to Animated.
//
// Step 20: EVERY cell is a real frame of the reference video (24 fps, keyed with rembg,
// https://github.com/danielgatis/rembg), played forward in the video's own order, the way Gopi made it:
//   0-22    he lifts the magnifying glass to his eye
//   23-90   he walks, searching through it
//   91-121  he stops and peers at the label, brows knitting (it slows to a near stop by 121)
//   122-144 the "Aha!": glass swings down, finger points up (barely moving from about 136, still at 144)
// Step 19 left the walk at any of 10 points through 2 warped in-betweens, and "No verdict" played the lift backwards:
// he stepped back, his eyes closed and the glass swung down past his face (Gopi: "back step and eyes and mirror").
// The video has no other place two frames match (tested pose by pose, step20/assets-work/dmat.py), so nothing may skip
// or reverse: the whole story plays every time, from the shutter, and the answer only picks how it ends.
//   A verdict: on into the Aha, to the video's last frame; the sheet rises then, over him standing still.
//   No verdict or any error: he stays at 121, peering, puzzled, and the sheet rises.
//   Still no answer at 121: he holds the peer, rocking gently through its last frames (121 back to 110 and forward
//   again: the only part of the video still enough to play both ways) until it comes.
// 24 fps, the video's own speed (step 20 played it at 20 fps, 0.83x; Gopi asked for a little faster). No rate
// between 20 and 30 fps divides a 60 Hz refresh evenly, and 30 would be faster than the original, so each frame
// shows for 2 or 3 refreshes in turn (33 / 50 ms, like film on TV; Android's native driver steps at 60 Hz even on a
// 120 Hz screen). Every frame is real and plays in order, so this is the only unevenness.
// Reduce Motion: one still frame of the walk.
//
// Everything runs off ONE clock counting frames from the shutter, on the UI thread (native driver). When the answer
// arrives JS works out the ending a little ahead of the clock and hands it over, so no frame is ever cut short.

export const READING_FPS = 24;
export const FRAME_MS = 1000 / READING_FPS;
export const VIDEO_FRAMES = 145;
/** The last frame of the peer, just before the Aha. */
export const PEER_END = 121;
/** The waiting rock runs PEER_END -> IDLE_FROM -> PEER_END ... (he has stopped walking by then: legs move < 4%). */
export const IDLE_FROM = 110;
export const IDLE_PERIOD = 2 * (PEER_END - IDLE_FROM);
export const AHA_START = PEER_END + 1;
export const LAST_FRAME = VIDEO_FRAMES - 1;
/** After he comes to rest (the Aha's last frame, or the peer on a "No verdict"), the sheet rises this many frames later. */
export const REST_FRAMES = 2;
/** Frame shown under Reduce Motion (walking, glass at his eye). */
export const STILL_FRAME = 31;
/** The clock runs this many frames (2 minutes; every scan gives up long before). */
export const CLOCK_FRAMES = 120 * READING_FPS;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/**
 * Where Android's 60 fps samples fall within a frame: every 1/SAMPLE_PHASES of a frame (24 fps: a sample is 0.4 frame,
 * so 0, 0.4, 0.8, 0.2, 0.6).
 */
export const SAMPLE_PHASES = 60 / gcd(60, READING_FPS);
/**
 * The clock starts half a phase in (24 fps: 0.1 frame), so its whole frame changes as far as possible from any sample:
 * Android's native driver precomputes 60 fps samples whose sums drift by 1e-14, which on an exact boundary could floor
 * to the frame before and hold one pose a sample short and the next a sample long.
 */
export const CLOCK_OFFSET = 1 / (2 * SAMPLE_PHASES);
/** JS hands the ending to the UI thread this many frames ahead of the clock, so it always arrives in time. */
export const LEAD_FRAMES = 2;

export type Outcome = 'pending' | 'result' | 'error';

/**
 * Which ending a scan state gets. Only a verdict earns the Aha; "No verdict", network errors and timeouts all
 * arrive as `error` and end on the puzzled peer.
 */
export function outcomeOf(state: { status: 'reading' | 'done' | 'error' }): Outcome {
  return state.status === 'done' ? 'result' : state.status === 'error' ? 'error' : 'pending';
}

/** The clock frame on screen `ms` after the clock started. */
export const frameAt = (ms: number) => Math.max(0, Math.floor(ms / FRAME_MS + CLOCK_OFFSET));

/** The video frame shown at clock frame f while there is no answer yet. */
export function waitingFrame(f: number): number {
  if (f <= PEER_END) return f;
  const m = (f - PEER_END) % IDLE_PERIOD;
  return PEER_END - (m <= IDLE_PERIOD / 2 ? m : IDLE_PERIOD - m);
}

/**
 * How he ends. From clock frame `start` the video frame is `from + (f - start)`, forward one frame per frame, until
 * `end` (the Aha's last frame, or PEER_END for "No verdict"), which then holds.
 */
export type EndingPlan = { outcome: Exclude<Outcome, 'pending'>; start: number; from: number; end: number };

/** The ending, for an answer the clock can act on from frame `earliest` on. */
export function planEnding(earliest: number, outcome: Exclude<Outcome, 'pending'>): EndingPlan {
  const end = outcome === 'result' ? LAST_FRAME : PEER_END;
  // The story plays to PEER_END whatever the answer; the ending only differs after it. Once he is rocking, he heads
  // forward from the frame he is on (at the top of the rock that is the same frame or the next one).
  const start = Math.max(earliest, PEER_END + 1);
  return { outcome, start, from: Math.min(end, waitingFrame(start - 1) + 1), end };
}

/** The video frame on screen at clock frame f (whole). */
export function shownAt(f: number, plan: EndingPlan | null): number {
  if (!plan || f < plan.start) return waitingFrame(f);
  return Math.min(plan.end, plan.from + f - plan.start);
}

/** Clock frame the ending shows: the Aha's first frame, or him coming to rest on PEER_END. */
export function endingShownFrame(plan: EndingPlan): number {
  if (plan.outcome === 'result') return plan.start + (AHA_START - plan.from);
  // Already on PEER_END the frame before (the story's end, or the top of the rock): he came to rest then.
  return plan.start + (PEER_END - plan.from) - (waitingFrame(plan.start - 1) === PEER_END ? 1 : 0);
}

/** Clock frame the result sheet rises on: he is still (the Aha's last frame, or resting on the peer). */
export const sheetFrame = (plan: EndingPlan) =>
  (plan.outcome === 'result' ? plan.start + (LAST_FRAME - plan.from) : endingShownFrame(plan)) + REST_FRAMES;

/** Far beyond the clock: "not yet". */
export const NEVER = 1e6;

/** The numbers JS hands to the UI thread for a plan (see graphFrame). */
export type EndingValues = { start: number; from: number; end: number };
export const WAITING: EndingValues = { start: NEVER, from: 0, end: 0 };
export const endingValues = (plan: EndingPlan): EndingValues => ({ start: plan.start, from: plan.from, end: plan.end });

/** What Animated.interpolate computes (linear between points, clamped), so the graph's arithmetic can be replayed here. */
export function interpolate(t: { inputRange: readonly number[]; outputRange: readonly number[] }, v: number) {
  const r = t.inputRange;
  const o = t.outputRange;
  if (v <= r[0]) return o[0];
  if (v >= r[r.length - 1]) return o[o.length - 1];
  let i = 1;
  while (r[i] < v) i++;
  return o[i - 1] + ((v - r[i - 1]) / (r[i] - r[i - 1])) * (o[i] - o[i - 1]);
}

/** Interpolate tables the graph uses (ReadingMascot builds the same nodes from them). */
export const STEP = { inputRange: [-1, 0], outputRange: [0, 1] } as const;
/** max(0, x) for any x the clock reaches. */
export const RELU = { inputRange: [0, 1e5], outputRange: [0, 1e5] } as const;
/** The rock: 0 .. IDLE_PERIOD/2 .. 0. */
export const ROCK = { inputRange: [0, IDLE_PERIOD / 2, IDLE_PERIOD], outputRange: [0, IDLE_PERIOD / 2, 0] } as const;

/** 0 before 0, 1 from 0 on, for a whole number. */
export const step = (x: number) => interpolate(STEP, x);

/** The sprite sheets: which video frames each holds. */
export type Part = { sheet: SpriteSheet; first: number };

/**
 * The video frame (whole) and each sheet's opacity (exactly 0 or 1) and cell, from the clock's whole frame f and
 * the EndingValues, with the same arithmetic ReadingMascot builds from Animated nodes (add, multiply, modulo,
 * clamped interpolate). Any float residue is rounded off once, at the end (x + 0.5, whole).
 */
export function graphFrame(f: number, v: EndingValues) {
  const d = interpolate(RELU, f - PEER_END);
  const waiting = f - d - interpolate(ROCK, ((d % IDLE_PERIOD) + IDLE_PERIOD) % IDLE_PERIOD);
  const ended = step(f - v.start);
  const ending = v.end - interpolate(RELU, v.end - v.from - (f - v.start));
  const frame = frameIndex(waiting + ended * (ending - waiting) + 0.5);
  return {
    frame,
    parts: PARTS.map(({ sheet, first }) => ({ on: step(frame - first) - step(frame - (first + sheet.frames)), cell: frame - first })),
  };
}

/** A sprite sheet: `frames` cells of `cell` px in a `cols`-wide grid; `box` is where a cell sits in the 270 x 340 frame. */
export type SpriteSheet = { frames: number; cols: number; cell: readonly [number, number]; box: readonly [number, number, number, number]; size: readonly [number, number] };
/** Each cell has a 2 px transparent gutter, so neighbouring frames never bleed in when the sheet is scaled. */
export const GUTTER = 2;
export const FRAME_SIZE = [270, 340] as const;
export const START_SHEET: SpriteSheet = { frames: 63, cols: 9, cell: [221, 257], box: [44, 77, 261, 330], size: [1989, 1799] };
export const SEARCH_SHEET: SpriteSheet = { frames: 56, cols: 8, cell: [232, 265], box: [38, 79, 266, 340], size: [1856, 1855] };
export const END_SHEET: SpriteSheet = { frames: 26, cols: 7, cell: [269, 331], box: [1, 1, 266, 328], size: [1883, 1324] };
/** reading-start.webp: video 0-62; reading-search.webp: 63-118; reading-end.webp: 119-144. */
export const PARTS: readonly Part[] = [
  { sheet: START_SHEET, first: 0 },
  { sheet: SEARCH_SHEET, first: 63 },
  { sheet: END_SHEET, first: 119 },
];
export const SHEETS = PARTS.map((p) => p.sheet);

/** Top-left of frame `i` in the sheet, in sheet px (negated, ready for a translate). */
export function cellOffset(sheet: SpriteSheet, i: number) {
  return { x: -((i % sheet.cols) * sheet.cell[0] + GUTTER), y: -(Math.floor(i / sheet.cols) * sheet.cell[1] + GUTTER) };
}

/**
 * The whole-frame index of a frame clock: x - (x mod 1), which is what ReadingMascot builds from Animated.modulo on the
 * UI thread (Android computes the modulo as ((x % 1) + 1) % 1, as here). Whole to within float rounding (1e-15), so
 * the sheet lookup below never lands part way between two cells.
 */
export function frameIndex(x: number): number {
  return x - (((x % 1) + 1) % 1);
}

/**
 * Animated.interpolate table from a whole-frame index (see frameIndex) to a sheet offset, one point per frame, each
 * offset rounded with `snap` (PixelRatio.roundToNearestPixel on device) so cell edges sit on whole device pixels.
 *
 * Step 16 used a step table with 1e-6-wide ramps between frames on the raw clock. On Android the native driver plays a
 * timing as precomputed 60 fps samples, and every 5th sample of the gentle exit (from 12 - 1e-6 down to 0) fell inside
 * a ramp: the sheet stood 7-49% of the way to the next cell and two half-mascots showed (Gopi's video, 10.45-10.53 s).
 * Whole-frame indexes on integer points can't do that: at a breakpoint, interpolate returns that breakpoint's value.
 */
export function cellTable(sheet: SpriteSheet, axis: 'x' | 'y', scale: number, frames = sheet.frames, snap: (v: number) => number = (v) => v) {
  const inputRange: number[] = [];
  const outputRange: number[] = [];
  for (let i = 0; i < frames; i++) {
    inputRange.push(i);
    outputRange.push(snap(cellOffset(sheet, i)[axis] * scale));
  }
  // A one-frame table still needs two points.
  if (frames === 1) { inputRange.push(1); outputRange.push(outputRange[0]); }
  return { inputRange, outputRange, extrapolate: 'clamp' as const };
}

/** Status line steps. The model reports no progress, so these name what happens and never say how far along. */
export const READING_STEPS: readonly [number, string][] = [
  [0, 'Reading the label'],
  [2000, 'Checking for added sugars'],
  [4500, 'Weighing the verdict'],
  [8000, 'Still reading. Long labels take a little longer.'],
];

export function readingStatus(ms: number): string {
  let text = READING_STEPS[0][1];
  for (const [at, step] of READING_STEPS) if (ms >= at) text = step;
  return text;
}

/** When the status line next changes (ms after the shutter), or null after the last step. */
export function nextStatusAt(ms: number): number | null {
  for (const [at] of READING_STEPS) if (at > ms) return at;
  return null;
}

/** Lines the pill may use for a status: one for the short steps (Android must never wrap them), two for the long wait. */
export function statusLines(text: string): 1 | 2 {
  return text === READING_STEPS[READING_STEPS.length - 1][1] ? 2 : 1;
}
