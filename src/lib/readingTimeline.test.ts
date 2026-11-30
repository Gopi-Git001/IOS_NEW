import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AHA_FRAME, AHA_FRAMES, AHA_SHEET, cellOffset, exitAt, FRAME_MS, GUTTER, INTRO_FRAMES, LOOP_FRAMES, lowerFrom, MIN_SHOW_MS,
  nextStatusAt, outcomeOf, READING_FPS, readingStatus, revealDelay, SEARCH_SHEET, searchFrameAt, searchIndex, SHEET_DELAY_MS,
  STILL_FRAME, cellTable, frameIndex, WALK_SHIFT,
} from './readingTimeline';
import { combine } from './combine';

test('12 fps, on twos of the 24 fps reference video', () => {
  assert.equal(READING_FPS, 12);
  assert.equal(FRAME_MS, 1000 / 12);
  assert.equal(SEARCH_SHEET.frames, INTRO_FRAMES + LOOP_FRAMES);
  assert.equal(AHA_SHEET.frames, AHA_FRAMES);
});

test('waiting: the intro plays once, then the walk repeats', () => {
  assert.equal(searchFrameAt(0), 0);
  assert.equal(searchFrameAt(11 * FRAME_MS + 1), 11);
  assert.equal(searchFrameAt(INTRO_FRAMES * FRAME_MS + 1), INTRO_FRAMES);
  const lap = (INTRO_FRAMES + LOOP_FRAMES) * FRAME_MS;
  assert.equal(searchFrameAt(lap - 1), INTRO_FRAMES + LOOP_FRAMES - 1);
  assert.equal(searchFrameAt(lap + 1), INTRO_FRAMES);
  // A slow scan (over 12 s) just keeps walking.
  const late = searchFrameAt(14_000);
  assert.ok(late >= INTRO_FRAMES && late < INTRO_FRAMES + LOOP_FRAMES);
});

test('the two-clock Animated graph shows the same frame as the timeline, every 5 ms for 20 s', () => {
  for (let ms = 0; ms < 20_000; ms += 5) {
    const t = ms / FRAME_MS;
    const intro = Math.min(INTRO_FRAMES, t); // Animated.timing 0 → 12, once
    const walk = t % LOOP_FRAMES; // Animated.loop(timing 0 → 30)
    assert.ok(Math.abs(searchIndex(intro, walk) - searchFrameAt(ms)) < 1e-9, `at ${ms} ms`);
  }
});

test('whole-frame index: floor, to within float rounding (never part way to the next frame)', () => {
  for (const x of [0, 0.2, 0.9999999, 1, 2.9999999999999996, 3.0000000000000004, 10.999999083, 11.999999, 29.8, 41]) {
    assert.ok(Math.abs(frameIndex(x) - Math.floor(x)) < 1e-12, `${x}`);
  }
});

/** What Animated.interpolate returns (linear between points, clamped), as the native driver computes it. */
function interpolate(t: { inputRange: number[]; outputRange: number[] }, v: number) {
  const r = t.inputRange;
  const o = t.outputRange;
  if (v <= r[0]) return o[0];
  if (v >= r[r.length - 1]) return o[o.length - 1];
  let i = 1;
  while (r[i] < v) i++;
  return o[i - 1] + ((v - r[i - 1]) / (r[i] - r[i - 1])) * (o[i] - o[i - 1]);
}

/** Android's native timing: precomputed 60 fps samples, value = from + frames[k] * (to - from) (FrameBasedAnimationDriver). */
function androidSamples(from: number, to: number, durationMs: number) {
  const n = Math.round(durationMs / (1000 / 60));
  return Array.from({ length: n + 1 }, (_, k) => from + (k / n) * (to - from));
}

test('cell tables land exactly on a cell, snapped to device pixels', () => {
  const ratio = 2.75; // Gopi's phone class: 1080 px wide at 392.7 dp
  const snap = (v: number) => Math.round(v * ratio) / ratio;
  const scale = 0.6187;
  const x = cellTable(SEARCH_SHEET, 'x', scale, SEARCH_SHEET.frames, snap);
  const y = cellTable(SEARCH_SHEET, 'y', scale, SEARCH_SHEET.frames, snap);
  assert.equal(x.inputRange.length, SEARCH_SHEET.frames);
  for (let f = 0; f < SEARCH_SHEET.frames; f++) {
    const cell = cellOffset(SEARCH_SHEET, f);
    assert.ok(Math.abs(interpolate(x, frameIndex(f + 0.999)) - snap(cell.x * scale)) < 1e-9, `x of frame ${f}`);
    assert.ok(Math.abs(interpolate(y, frameIndex(f + 0.5)) - snap(cell.y * scale)) < 1e-9, `y of frame ${f}`);
    const px = interpolate(x, f) * ratio;
    assert.ok(Math.abs(px - Math.round(px)) < 1e-6, 'whole device pixels');
  }
  assert.deepEqual(cellOffset(SEARCH_SHEET, 0), { x: -GUTTER, y: -GUTTER });
  assert.deepEqual(cellOffset(SEARCH_SHEET, 8), { x: -(SEARCH_SHEET.cell[0] + GUTTER), y: -(SEARCH_SHEET.cell[1] + GUTTER) });
});

test('Android native driver samples never put the sheet between two cells (step 16 split-mascot bug)', () => {
  const scale = 0.6187;
  const cellsAt = (sheet: typeof SEARCH_SHEET, frames: number, v: number) => {
    const ox = interpolate(cellTable(sheet, 'x', scale, frames), frameIndex(v));
    const oy = interpolate(cellTable(sheet, 'y', scale, frames), frameIndex(v));
    return Array.from({ length: frames }, (_, i) => cellOffset(sheet, i)).findIndex((c) => Math.abs(c.x * scale - ox) < 1e-9 && Math.abs(c.y * scale - oy) < 1e-9);
  };
  // Gentle exit from every intro frame, as ReadingMascot starts it (from + 1 - 1e-6 down to 0).
  for (let from = 0; from < INTRO_FRAMES; from++) {
    const samples = androidSamples(from + 1 - 1e-6, 0, (from + 1) * FRAME_MS);
    let last = from;
    for (const v of samples) {
      const cell = cellsAt(SEARCH_SHEET, INTRO_FRAMES, v);
      assert.ok(cell >= 0, `exit from ${from}: value ${v} must be on a cell`);
      assert.ok(cell <= last && last - cell <= 1, 'steps down one frame at a time');
      last = cell;
    }
    assert.equal(last, 0);
  }
  // Intro, walk (with its shift) and the Aha: every sample on a cell.
  for (const v of androidSamples(0, INTRO_FRAMES, INTRO_FRAMES * FRAME_MS)) assert.ok(cellsAt(SEARCH_SHEET, SEARCH_SHEET.frames, v) >= 0);
  for (const w of androidSamples(0, LOOP_FRAMES, LOOP_FRAMES * FRAME_MS)) {
    const i = searchIndex(INTRO_FRAMES, w);
    assert.ok(Number.isInteger(i) && i >= INTRO_FRAMES && i < SEARCH_SHEET.frames);
    assert.equal(i, INTRO_FRAMES + ((Math.floor(w) + WALK_SHIFT) % LOOP_FRAMES));
  }
  for (const v of androidSamples(0, AHA_FRAMES, AHA_FRAMES * FRAME_MS)) assert.ok(cellsAt(AHA_SHEET, AHA_FRAMES, v) >= 0);
});

test('the sheets fit their grids and stay within a phone GPU texture limit', () => {
  for (const sheet of [SEARCH_SHEET, AHA_SHEET]) {
    const rows = Math.ceil(sheet.frames / sheet.cols);
    assert.deepEqual(sheet.size, [sheet.cols * sheet.cell[0], rows * sheet.cell[1]]);
    assert.ok(Math.max(...sheet.size) <= 2048);
    assert.deepEqual([sheet.box[2] - sheet.box[0] + 2 * GUTTER, sheet.box[3] - sheet.box[1] + 2 * GUTTER], [...sheet.cell]);
  }
  assert.ok(STILL_FRAME >= INTRO_FRAMES && STILL_FRAME < SEARCH_SHEET.frames);
});

test('outcomes: only a verdict gets the Aha; No verdict and errors get the gentle exit', () => {
  assert.equal(outcomeOf({ status: 'reading' }), 'pending');
  assert.equal(outcomeOf({ status: 'done' }), 'result');
  assert.equal(outcomeOf({ status: 'error' }), 'error');
});

test('every way a scan can end maps to the right ending', () => {
  const read = { verdict: 'BAD' as const, headline: 'h', naturalSugars: [], addedSugars: ['Sucrose'], sweeteners: [] };
  const decided = (verdict: 'CLEAN' | 'OKAY' | 'BAD') => ({ status: 'decided' as const, verdict, confidence: 0.9, model: 'm' });
  const cases: [string, ReturnType<typeof combine>, 'result' | 'error'][] = [
    ['CLEAN', combine(decided('CLEAN'), { ...read, verdict: 'CLEAN', addedSugars: [] }, false), 'result'],
    ['OKAY', combine(decided('OKAY'), { ...read, verdict: 'OKAY' }, false), 'result'],
    ['BAD', combine(decided('BAD'), read, false), 'result'],
    ['lists timed out after a verdict (slow scan)', combine(decided('BAD'), null, true, false, true), 'result'],
    ['not a label (No verdict)', combine({ status: 'not_a_label', model: 'm' }, null, true), 'error'],
    ['unreadable photo', combine(decided('CLEAN'), null, true, true), 'error'],
    ['reader down, Jev unavailable (network error)', combine({ status: 'unavailable', reason: 'x' }, null, true), 'error'],
    ['timeout with no verdict', combine(null, null, true, false, true, true), 'error'],
  ];
  for (const [name, update, ending] of cases) {
    assert.ok(update, name);
    assert.equal(outcomeOf(update), ending, name);
  }
});

test('result: the sheet rises after the whole Aha, with the pose held', () => {
  assert.equal(SHEET_DELAY_MS.result, Math.round(AHA_FRAMES * FRAME_MS));
  assert.ok(SHEET_DELAY_MS.result - AHA_FRAME * FRAME_MS >= 500, 'the Aha pose holds at least half a second before the sheet');
  assert.equal(revealDelay(5000, 'result'), SHEET_DELAY_MS.result);
  assert.equal(revealDelay(14_000, 'result'), SHEET_DELAY_MS.result);
});

test('fast answer: the mascot still shows at least 0.6 s from the shutter', () => {
  assert.equal(exitAt(200), MIN_SHOW_MS);
  assert.equal(exitAt(900), 900);
  assert.equal(revealDelay(200, 'result'), MIN_SHOW_MS - 200 + SHEET_DELAY_MS.result);
  assert.equal(revealDelay(200, 'error'), MIN_SHOW_MS - 200 + SHEET_DELAY_MS.error);
});

test('gentle exit lowers the glass from where he is', () => {
  // Still lifting it (a very fast error): from the current intro frame.
  assert.equal(lowerFrom(MIN_SHOW_MS), Math.floor(MIN_SHOW_MS / FRAME_MS));
  // Walking: from the top of the lift.
  assert.equal(lowerFrom(5000), INTRO_FRAMES - 1);
  assert.equal(revealDelay(3000, 'error'), SHEET_DELAY_MS.error);
});

test('reduce motion: the answer shows at once', () => {
  assert.equal(revealDelay(200, 'result', true), 0);
  assert.equal(revealDelay(4000, 'error', true), 0);
});

test('status line steps on a timer, with the long-wait line from 8 s', () => {
  assert.equal(readingStatus(0), 'Reading the label');
  assert.equal(readingStatus(2500), 'Checking for added sugars');
  assert.equal(readingStatus(5000), 'Weighing the verdict');
  assert.equal(readingStatus(8000), 'Still reading. Long labels take a little longer.');
  assert.equal(nextStatusAt(0), 2000);
  assert.equal(nextStatusAt(7999), 8000);
  assert.equal(nextStatusAt(8000), null);
});
