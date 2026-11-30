// The "Reading the label" mascot: its frames, where each one sits in the sprite sheets, and when the result sheet
// may rise. Pure maths, so it's unit-tested (readingTimeline.test.ts) and ReadingMascot.tsx only wires it to Animated.
//
// The frames are cut from Gopi's reference video (24 fps) and keyed with rembg (https://github.com/danielgatis/rembg).
// They play at 12 fps (every other video frame, "on twos"), packed into two sprite sheets in assets/reading/:
//   reading-search.webp  frames 0-11  the intro: he lifts the magnifying glass to his eye (video 0-22, plays once)
//                        frames 12-41 the search walk, repeated until the answer comes (video 23-81). The video has
//                        no seamless loop, so the walk's first 4 frames morph video 83-89 into 23-29 (OpenCV
//                        Farneback optical flow, https://docs.opencv.org/4.x/dc/d6b/group__video__track.html)
//   reading-aha.webp     frames 0-11  the "Aha!": glass swings down, finger points up (video 122-144)
// No verdict (or any error) plays the intro backwards instead (he lowers the glass): never the triumphant Aha.
// Reduce Motion: one still frame of the walk.

export const READING_FPS = 12;
export const FRAME_MS = 1000 / READING_FPS;
export const INTRO_FRAMES = 12;
export const LOOP_FRAMES = 30;
export const AHA_FRAMES = 12;
/** Aha frame where the finger is up (video frame 132). */
export const AHA_FRAME = 5;
/** Search-sheet frame shown under Reduce Motion (the walk, glass at his eye). */
export const STILL_FRAME = INTRO_FRAMES + 4;
/** Cross-dissolve from wherever he is into the Aha (or the lowered glass). */
export const DISSOLVE_MS = 2 * FRAME_MS;
/** The reading screen never just flashes: a very fast answer still shows the mascot this long. */
export const MIN_SHOW_MS = 600;
/** After the ending starts: the sheet rises once the Aha pose is reached (a result) or the glass is part way down. */
export const SHEET_DELAY_MS = { result: Math.round(AHA_FRAME * FRAME_MS), error: 500 } as const;

export type Outcome = 'pending' | 'result' | 'error';

/**
 * Which ending a scan state gets. Only a verdict earns the Aha; "No verdict", network errors and timeouts all
 * arrive as `error` and get the gentle exit.
 */
export function outcomeOf(state: { status: 'reading' | 'done' | 'error' }): Outcome {
  return state.status === 'done' ? 'result' : state.status === 'error' ? 'error' : 'pending';
}

/** When the mascot starts its ending, given when the answer arrived (ms after the shutter). */
export function exitAt(arrivedMs: number): number {
  return Math.max(arrivedMs, MIN_SHOW_MS);
}

/** How long to hold the reading screen after the answer arrives before the result sheet rises (ms). */
export function revealDelay(arrivedMs: number, outcome: Exclude<Outcome, 'pending'>, reducedMotion = false): number {
  if (reducedMotion) return 0;
  return exitAt(arrivedMs) + SHEET_DELAY_MS[outcome] - arrivedMs;
}

const frameAt = (ms: number) => Math.max(0, Math.floor(ms / FRAME_MS));

/** Search-sheet frame `ms` after the shutter while waiting: the intro once, then the walk forever. */
export function searchFrameAt(ms: number): number {
  const f = frameAt(ms);
  return f < INTRO_FRAMES ? f : INTRO_FRAMES + ((f - INTRO_FRAMES) % LOOP_FRAMES);
}

/**
 * The same thing as ReadingMascot's Animated graph computes it on the UI thread, from two clocks started together:
 * `intro` runs 0 → INTRO_FRAMES once, `walk` runs 0 → LOOP_FRAMES and repeats. The walk is shifted so it is on its
 * first frame exactly when the intro ends. Kept here so the test can check the graph against searchFrameAt.
 */
export const WALK_SHIFT = LOOP_FRAMES - (INTRO_FRAMES % LOOP_FRAMES);
export function searchIndex(intro: number, walk: number): number {
  const done = intro >= INTRO_FRAMES ? 1 : 0;
  const phase = (((walk + WALK_SHIFT) % LOOP_FRAMES) + LOOP_FRAMES) % LOOP_FRAMES;
  return intro + done * (INTRO_FRAMES + phase - intro);
}

/** The intro frame the gentle exit lowers the glass from: where he is in the intro, or its top once he's walking. */
export function lowerFrom(exitMs: number): number {
  return Math.min(INTRO_FRAMES - 1, frameAt(exitMs));
}

/** A sprite sheet: `frames` cells of `cell` px in a `cols`-wide grid; `box` is where a cell sits in the 270 x 340 frame. */
export type SpriteSheet = { frames: number; cols: number; cell: readonly [number, number]; box: readonly [number, number, number, number]; size: readonly [number, number] };
/** Each cell has a 2 px transparent gutter, so neighbouring frames never bleed in when the sheet is scaled. */
export const GUTTER = 2;
export const FRAME_SIZE = [270, 340] as const;
export const SEARCH_SHEET: SpriteSheet = { frames: INTRO_FRAMES + LOOP_FRAMES, cols: 7, cell: [222, 269], box: [43, 75, 261, 340], size: [1554, 1614] };
export const AHA_SHEET: SpriteSheet = { frames: AHA_FRAMES, cols: 4, cell: [268, 331], box: [2, 1, 266, 328], size: [1072, 993] };

/** Top-left of frame `i` in the sheet, in sheet px (negated, ready for a translate). */
export function cellOffset(sheet: SpriteSheet, i: number) {
  return { x: -((i % sheet.cols) * sheet.cell[0] + GUTTER), y: -(Math.floor(i / sheet.cols) * sheet.cell[1] + GUTTER) };
}

/** Holds each frame for its whole slot: an Animated.interpolate step table from a frame clock to a sheet offset. */
const EDGE = 1e-6;
export function stepTable(sheet: SpriteSheet, axis: 'x' | 'y', scale: number, frames = sheet.frames) {
  const inputRange: number[] = [];
  const outputRange: number[] = [];
  for (let i = 0; i < frames; i++) {
    const v = cellOffset(sheet, i)[axis] * scale;
    inputRange.push(i, i + 1 - EDGE);
    outputRange.push(v, v);
  }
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
