import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AHA_FRAME, AHA_FRAMES, AHA_SHEET, cellOffset, exitAt, FRAME_MS, GUTTER, INTRO_FRAMES, LOOP_FRAMES, lowerFrom, MIN_SHOW_MS,
  nextStatusAt, outcomeOf, READING_FPS, readingStatus, revealDelay, SEARCH_SHEET, searchFrameAt, searchIndex, SHEET_DELAY_MS,
  STILL_FRAME, stepTable,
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
    assert.equal(Math.floor(searchIndex(intro, walk) + 1e-9), searchFrameAt(ms), `at ${ms} ms`);
  }
});

test('step tables hold each frame for its whole slot and land on the right cell', () => {
  const scale = 1.5;
  const x = stepTable(SEARCH_SHEET, 'x', scale);
  const y = stepTable(SEARCH_SHEET, 'y', scale);
  assert.equal(x.inputRange.length, SEARCH_SHEET.frames * 2);
  for (let i = 1; i < x.inputRange.length; i++) assert.ok(x.inputRange[i] > x.inputRange[i - 1], 'strictly increasing');
  for (let f = 0; f < SEARCH_SHEET.frames; f++) {
    const at = (v: number) => {
      // What Animated.interpolate returns for a frame clock value v (linear between points, clamped).
      const k = x.inputRange.findIndex((r, i) => i > 0 && r >= v);
      const i = Math.max(1, k === -1 ? x.inputRange.length - 1 : k);
      const lerp = (out: number[]) => out[i - 1] + ((v - x.inputRange[i - 1]) / (x.inputRange[i] - x.inputRange[i - 1])) * (out[i] - out[i - 1]);
      return { x: lerp(x.outputRange), y: lerp(y.outputRange) };
    };
    const cell = cellOffset(SEARCH_SHEET, f);
    for (const v of [f, f + 0.5, f + 0.999]) {
      assert.ok(Math.abs(at(v).x - cell.x * scale) < 1e-3, `x of frame ${f} at ${v}`);
      assert.ok(Math.abs(at(v).y - cell.y * scale) < 1e-3, `y of frame ${f} at ${v}`);
    }
  }
  assert.deepEqual(cellOffset(SEARCH_SHEET, 0), { x: -GUTTER, y: -GUTTER });
  assert.deepEqual(cellOffset(SEARCH_SHEET, 8), { x: -(SEARCH_SHEET.cell[0] + GUTTER), y: -(SEARCH_SHEET.cell[1] + GUTTER) });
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

test('result: the sheet rises once the Aha pose is reached', () => {
  assert.equal(SHEET_DELAY_MS.result, Math.round(AHA_FRAME * FRAME_MS));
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
