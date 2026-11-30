// The "Reading the label" mascot: its frames, where each one sits in the sprite sheets, when he leaves the walk and
// when the result sheet may rise. Pure maths, so it's unit-tested (readingTimeline.test.ts) and ReadingMascot.tsx only
// wires it to Animated.
//
// The frames are cut from Gopi's reference video (24 fps) and keyed with rembg (https://github.com/danielgatis/rembg).
// Step 19: they play at 24 fps, every video frame (step 16-18 played every other one, 12 fps, which read as choppy).
// Five sprite sheets in assets/reading/, each at most 2048 px on a side:
//   reading-intro.webp        0-22  he lifts the magnifying glass to his eye (video 0-22, plays once)
//                             23-24 two in-betweens into the walk (the walk's loop seam starts on a different pose)
//   reading-walk.webp         0-59  the search walk, repeated until the answer comes (video 23-82). The video has no
//                                   seamless loop, so its first 8 frames morph video 83-90 into 23-30 (OpenCV
//                                   Farneback optical flow, https://docs.opencv.org/4.x/dc/d6b/group__video__track.html)
//   reading-aha.webp          0-22  the "Aha!": glass swings down, finger points up (video 122-144)
//   reading-exit-bridge.webp  two in-betweens from every 6th walk frame into the gentle exit (intro frame 22)
//   reading-aha-bridge.webp   the same into the Aha (its frame 0); 20-21 from the end of the intro
// An in-between is ONE pose pushed along the optical flow, never two poses mixed, so nothing is ever see-through.
// No verdict (or any error) plays the intro backwards instead (he lowers the glass): never the triumphant Aha.
// Reduce Motion: one still frame of the walk.
//
// Everything runs off ONE clock counting frames from the shutter, on the UI thread (native driver). When the answer
// arrives JS picks the ending's first frame a little ahead of the clock and hands it over; from then on the switch
// happens on that exact frame, so no pose is ever cut short (Gopi's video showed the last walk pose for 8-51 ms).

export const READING_FPS = 24;
export const FRAME_MS = 1000 / READING_FPS;
/** The lift: intro frames 0-22. */
export const INTRO_FRAMES = 23;
/** The intro sheet also holds the two in-betweens into the walk. */
export const INTRO_CELLS = INTRO_FRAMES + 2;
/** Clock frame the walk starts on. */
export const WALK_START = INTRO_CELLS;
export const LOOP_FRAMES = 60;
export const AHA_FRAMES = 23;
/** Aha frame where the finger is up (video frame 132). */
export const AHA_FRAME = 10;
/** Walk frame shown under Reduce Motion (glass at his eye). */
export const STILL_FRAME = 8;
/** He can leave the walk after every GATE_EVERY-th walk frame (each has its own in-betweens). */
export const GATE_EVERY = 6;
export const GATES = LOOP_FRAMES / GATE_EVERY;
export const BRIDGE_FRAMES = 2;
/** First cell of the in-betweens from the end of the intro into the Aha (a fast verdict). */
export const AHA_INTRO_BRIDGE = GATES * BRIDGE_FRAMES;
/** The clock runs this many frames (2 minutes; every scan gives up long before). */
export const CLOCK_FRAMES = 120 * READING_FPS;
/** JS hands the ending to the UI thread this many frames ahead of the clock, so it always arrives in time. */
export const LEAD_FRAMES = 2;
/** The reading screen never just flashes: a very fast answer still shows the mascot this long. */
export const MIN_SHOW_MS = 600;
/**
 * After the ending starts: for a result the sheet rises once the whole Aha has played (the finger is up from AHA_FRAME,
 * so the pose holds about half a second). For an error it rises with the glass part way down.
 */
export const SHEET_DELAY_MS = { result: Math.round(AHA_FRAMES * FRAME_MS), error: 500 } as const;

export type Outcome = 'pending' | 'result' | 'error';

/**
 * Which ending a scan state gets. Only a verdict earns the Aha; "No verdict", network errors and timeouts all
 * arrive as `error` and get the gentle exit.
 */
export function outcomeOf(state: { status: 'reading' | 'done' | 'error' }): Outcome {
  return state.status === 'done' ? 'result' : state.status === 'error' ? 'error' : 'pending';
}

/** A frame count from a time (ms after the shutter): the frame on screen then. */
export const frameAt = (ms: number) => Math.max(0, Math.floor(ms / FRAME_MS));

/** The first clock frame the ending may start on, for an answer that arrived `arrivedMs` after the shutter. */
export function earliestEnd(arrivedMs: number): number {
  return Math.max(Math.ceil(MIN_SHOW_MS / FRAME_MS), frameAt(arrivedMs) + LEAD_FRAMES);
}

/**
 * How he leaves. `start`: the first frame that isn't the waiting animation. `content`: the first frame of the Aha or
 * of the lowering (after the in-betweens, if any). `bridge`: the first in-between cell in that ending's bridge sheet
 * (-1: none). `lower`: for the gentle exit, the intro frame shown at clock frame f is `lower - f`.
 */
export type EndingPlan = { outcome: Exclude<Outcome, 'pending'>; start: number; content: number; bridge: number; lower: number };

export function planEnding(earliest: number, outcome: Exclude<Outcome, 'pending'>): EndingPlan {
  if (outcome === 'error' && earliest < INTRO_FRAMES) {
    // Still lifting the glass: he lowers it again from where he is (frame earliest - 1 was the last one up).
    return { outcome, start: earliest, content: earliest, bridge: -1, lower: 2 * earliest - 2 };
  }
  if (outcome === 'result' && earliest <= INTRO_FRAMES) {
    // A fast verdict: the lift finishes, then the in-betweens from its last frame into the Aha.
    return { outcome, start: INTRO_FRAMES, content: INTRO_FRAMES + BRIDGE_FRAMES, bridge: AHA_INTRO_BRIDGE, lower: 0 };
  }
  // Walking: finish the walk up to the next gate frame (at most GATE_EVERY - 1 more frames), then its in-betweens.
  let start = Math.max(earliest, WALK_START + 1);
  while ((start - 1 - WALK_START) % GATE_EVERY !== 0) start++;
  const gate = ((start - 1 - WALK_START) % LOOP_FRAMES) / GATE_EVERY;
  const content = start + BRIDGE_FRAMES;
  return { outcome, start, content, bridge: gate * BRIDGE_FRAMES, lower: outcome === 'error' ? INTRO_FRAMES - 1 + content : 0 };
}

/** When the result sheet rises (ms after the shutter). */
export const sheetAt = (plan: EndingPlan) => plan.content * FRAME_MS + SHEET_DELAY_MS[plan.outcome];

/** Far beyond the clock: "not yet". */
export const NEVER = 1e6;

/** The numbers JS hands to the UI thread for a plan (see graphFrame). */
export type EndingValues = { start: number; exitBridge: number; lowerAt: number; ahaBridge: number; ahaAt: number; lower: number; bridge: number };
export const WAITING: EndingValues = { start: NEVER, exitBridge: NEVER, lowerAt: NEVER, ahaBridge: NEVER, ahaAt: NEVER, lower: 0, bridge: 0 };
export function endingValues(plan: EndingPlan): EndingValues {
  const exit = plan.outcome === 'error';
  return {
    start: plan.start,
    exitBridge: exit ? plan.start : NEVER,
    lowerAt: exit ? plan.content : NEVER,
    ahaBridge: exit ? NEVER : plan.start,
    ahaAt: exit ? NEVER : plan.content,
    lower: exit ? plan.lower : 0,
    bridge: Math.max(0, plan.bridge),
  };
}

export type Shown = { layer: 'intro' | 'walk' | 'exitBridge' | 'ahaBridge' | 'aha'; frame: number };

/** What is on screen at clock frame f (whole), waiting or with an ending planned. The reference for the graph. */
export function shownAt(f: number, plan: EndingPlan | null): Shown {
  if (!plan || f < plan.start) return f < WALK_START ? { layer: 'intro', frame: f } : { layer: 'walk', frame: (f - WALK_START) % LOOP_FRAMES };
  if (f < plan.content) return { layer: plan.outcome === 'error' ? 'exitBridge' : 'ahaBridge', frame: plan.bridge + f - plan.start };
  if (plan.outcome === 'result') return { layer: 'aha', frame: Math.min(AHA_FRAMES - 1, f - plan.content) };
  return { layer: 'intro', frame: Math.max(0, plan.lower - f) };
}

/** 0 before 0, 1 from 0 on, for a whole number: interpolate([-1, 0] -> [0, 1], clamped), as the graph builds it. */
export const step = (x: number) => Math.min(1, Math.max(0, x + 1));

/**
 * Each layer's opacity (always exactly 0 or 1) and frame, from the clock's whole frame f and the EndingValues, with
 * the same arithmetic ReadingMascot builds from Animated nodes (add, multiply, modulo, clamped interpolate).
 */
export function graphFrame(f: number, v: EndingValues) {
  const ended = step(f - v.start);
  const walking = step(f - WALK_START);
  return {
    intro: { on: (1 - walking) * (1 - ended) + step(f - v.lowerAt), frame: f + ended * (v.lower - 2 * f) },
    walk: { on: walking * (1 - ended), frame: (f + LOOP_FRAMES - WALK_START) % LOOP_FRAMES },
    exitBridge: { on: step(f - v.exitBridge) - step(f - v.lowerAt), frame: v.bridge + f - v.start },
    ahaBridge: { on: step(f - v.ahaBridge) - step(f - v.ahaAt), frame: v.bridge + f - v.start },
    aha: { on: step(f - v.ahaAt), frame: f - v.ahaAt },
  };
}

/** A sprite sheet: `frames` cells of `cell` px in a `cols`-wide grid; `box` is where a cell sits in the 270 x 340 frame. */
export type SpriteSheet = { frames: number; cols: number; cell: readonly [number, number]; box: readonly [number, number, number, number]; size: readonly [number, number] };
/** Each cell has a 2 px transparent gutter, so neighbouring frames never bleed in when the sheet is scaled. */
export const GUTTER = 2;
export const FRAME_SIZE = [270, 340] as const;
export const INTRO_SHEET: SpriteSheet = { frames: INTRO_CELLS, cols: 5, cell: [222, 263], box: [43, 77, 261, 336], size: [1110, 1315] };
export const WALK_SHEET: SpriteSheet = { frames: LOOP_FRAMES, cols: 9, cell: [223, 269], box: [42, 75, 261, 340], size: [2007, 1883] };
export const AHA_SHEET: SpriteSheet = { frames: AHA_FRAMES, cols: 6, cell: [269, 331], box: [1, 1, 266, 328], size: [1614, 1324] };
export const EXIT_BRIDGE_SHEET: SpriteSheet = { frames: GATES * BRIDGE_FRAMES, cols: 5, cell: [222, 265], box: [43, 77, 261, 338], size: [1110, 1060] };
export const AHA_BRIDGE_SHEET: SpriteSheet = { frames: GATES * BRIDGE_FRAMES + BRIDGE_FRAMES, cols: 6, cell: [223, 268], box: [44, 75, 263, 339], size: [1338, 1072] };
export const SHEETS = [INTRO_SHEET, WALK_SHEET, AHA_SHEET, EXIT_BRIDGE_SHEET, AHA_BRIDGE_SHEET] as const;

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
