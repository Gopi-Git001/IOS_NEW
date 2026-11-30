// The "Reading the label" mascot: which frame of which clip to show at a given moment, and when the result
// sheet may rise. Pure maths, so phones (ReadingMascot.tsx) and the web (ReadingMascot.web.tsx) agree, and it's
// unit-tested (readingTimeline.test.ts).
//
// The clips are cut from Gopi's reference video (24 fps), keyed with rembg (https://github.com/danielgatis/rembg):
//   intro  = video frames 0-22    he lifts the magnifying glass to his eye (plays once)
//   loop   = video frames 23-83   the bouncy search walk, repeated until the answer comes. The video has no
//            seamless loop, so its first 8 frames are an optical-flow morph of frames 84-91 into 23-30
//            (OpenCV Farneback flow, https://docs.opencv.org/4.x/dc/d6b/group__video__track.html)
//   outro  = video frames 122-144 the "Aha!": glass swings down, finger points up (pose reached at frame 133)
// An error plays the intro backwards (he lowers the glass) instead of the Aha. Reduce Motion: one still frame (30).

export const READING_FPS = 24;
export const INTRO_FRAMES = 23;
export const LOOP_FRAMES = 61;
export const OUTRO_FRAMES = 23;
/** Outro frame where the Aha pose is reached (video frame 133). */
export const AHA_FRAME = 11;
/** Cross-dissolve from wherever he is into the outro (or the reversed intro). */
export const DISSOLVE_MS = (4 / READING_FPS) * 1000;
/** The reading screen never just flashes: a very fast answer still shows the mascot this long. */
export const MIN_SHOW_MS = 600;
/** After the answer: the sheet rises once the Aha pose is reached (a result) or the glass is part way down (error). */
export const SHEET_DELAY_MS = { result: Math.round((AHA_FRAME / READING_FPS) * 1000), error: 500 } as const;

export type Outcome = 'pending' | 'result' | 'error';
export type Clip = 'intro' | 'loop' | 'outro' | 'reverse';
/** One image to draw. `reverse` is an intro frame shown while the intro plays backwards. */
export type Layer = { clip: Clip; frame: number; opacity: number };

const frameAt = (ms: number) => Math.max(0, Math.floor((ms * READING_FPS) / 1000));

/** The intro, then the search loop forever. */
function searching(ms: number): Layer {
  const f = frameAt(ms);
  return f < INTRO_FRAMES ? { clip: 'intro', frame: f, opacity: 1 } : { clip: 'loop', frame: (f - INTRO_FRAMES) % LOOP_FRAMES, opacity: 1 };
}

/** When the mascot starts its ending, given when the answer arrived (ms after the reading screen appeared). */
export function exitAt(arrivedMs: number): number {
  return Math.max(arrivedMs, MIN_SHOW_MS);
}

/** How long to hold the reading screen after the answer arrives before the result sheet rises (ms). */
export function revealDelay(arrivedMs: number, outcome: Exclude<Outcome, 'pending'>, reducedMotion = false): number {
  if (reducedMotion) return 0;
  return exitAt(arrivedMs) + SHEET_DELAY_MS[outcome] - arrivedMs;
}

/**
 * What to draw `ms` after the reading screen appeared. `exitMs` is when the ending starts (exitAt), or null
 * while still waiting. One layer normally, two during a dissolve (the outgoing one first).
 */
export function mascotLayers(ms: number, exitMs: number | null, outcome: Outcome): Layer[] {
  if (exitMs === null || outcome === 'pending' || ms < exitMs) return [searching(ms)];
  const u = ms - exitMs;
  const a = Math.min(1, u / DISSOLVE_MS);
  let to: Layer;
  if (outcome === 'error') {
    // Lower the glass: the intro backwards, from where he is (the top of the lift once he's in the loop).
    const start = Math.min(INTRO_FRAMES - 1, frameAt(exitMs));
    to = { clip: 'reverse', frame: Math.max(0, start - frameAt(u)), opacity: a };
  } else {
    to = { clip: 'outro', frame: Math.min(OUTRO_FRAMES - 1, frameAt(u)), opacity: a };
  }
  if (a >= 1) return [{ ...to, opacity: 1 }];
  return [{ ...searching(Math.min(ms, exitMs + DISSOLVE_MS)), opacity: 1 - a }, to];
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

/** When the status line next changes (ms after the reading screen appeared), or null after the last step. */
export function nextStatusAt(ms: number): number | null {
  for (const [at] of READING_STEPS) if (at > ms) return at;
  return null;
}
