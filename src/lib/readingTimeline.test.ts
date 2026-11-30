import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AHA_BRIDGE_SHEET, AHA_FRAME, AHA_FRAMES, AHA_INTRO_BRIDGE, AHA_SHEET, BRIDGE_FRAMES, cellOffset, cellTable, CLOCK_FRAMES,
  earliestEnd, endingValues, EXIT_BRIDGE_SHEET, FRAME_MS, frameIndex, GATE_EVERY, GATES, graphFrame, GUTTER, INTRO_CELLS,
  INTRO_FRAMES, INTRO_SHEET, LEAD_FRAMES, LOOP_FRAMES, MIN_SHOW_MS, nextStatusAt, outcomeOf, planEnding, READING_FPS,
  readingStatus, SHEET_DELAY_MS, sheetAt, SHEETS, shownAt, statusLines, STILL_FRAME, WAITING, WALK_SHEET, WALK_START,
  type EndingPlan, type SpriteSheet,
} from './readingTimeline';
import { combine } from './combine';

test('24 fps: every frame of the 24 fps reference video', () => {
  assert.equal(READING_FPS, 24);
  assert.equal(FRAME_MS, 1000 / 24);
  assert.equal(INTRO_SHEET.frames, INTRO_CELLS);
  assert.equal(WALK_SHEET.frames, LOOP_FRAMES);
  assert.equal(AHA_SHEET.frames, AHA_FRAMES);
  assert.equal(EXIT_BRIDGE_SHEET.frames, GATES * BRIDGE_FRAMES);
  assert.equal(AHA_BRIDGE_SHEET.frames, AHA_INTRO_BRIDGE + BRIDGE_FRAMES);
  assert.equal(LOOP_FRAMES % GATE_EVERY, 0);
});

test('the sheets fit their grids and stay within 2048 px (a phone GPU texture limit)', () => {
  for (const sheet of SHEETS) {
    const rows = Math.ceil(sheet.frames / sheet.cols);
    assert.deepEqual(sheet.size, [sheet.cols * sheet.cell[0], rows * sheet.cell[1]]);
    assert.ok(Math.max(...sheet.size) <= 2048);
    assert.deepEqual([sheet.box[2] - sheet.box[0] + 2 * GUTTER, sheet.box[3] - sheet.box[1] + 2 * GUTTER], [...sheet.cell]);
  }
  assert.ok(STILL_FRAME >= 0 && STILL_FRAME < LOOP_FRAMES);
});

test('waiting: the intro plays once (with its two in-betweens), then the walk repeats', () => {
  assert.deepEqual(shownAt(0, null), { layer: 'intro', frame: 0 });
  assert.deepEqual(shownAt(INTRO_CELLS - 1, null), { layer: 'intro', frame: INTRO_CELLS - 1 });
  assert.deepEqual(shownAt(WALK_START, null), { layer: 'walk', frame: 0 });
  assert.deepEqual(shownAt(WALK_START + LOOP_FRAMES - 1, null), { layer: 'walk', frame: LOOP_FRAMES - 1 });
  assert.deepEqual(shownAt(WALK_START + LOOP_FRAMES, null), { layer: 'walk', frame: 0 });
  // A slow scan just keeps walking.
  assert.equal(shownAt(frameIndex(14_000 / FRAME_MS), null).layer, 'walk');
  assert.ok(CLOCK_FRAMES * FRAME_MS >= 60_000, 'the clock outlasts any scan');
});

const ALL_PLANS: EndingPlan[] = [];
for (let earliest = Math.ceil(MIN_SHOW_MS / FRAME_MS); earliest < WALK_START + 2 * LOOP_FRAMES + 3; earliest++) {
  ALL_PLANS.push(planEnding(earliest, 'result'), planEnding(earliest, 'error'));
}
const LAYERS = ['intro', 'walk', 'exitBridge', 'ahaBridge', 'aha'] as const;
const SHEET_OF: Record<(typeof LAYERS)[number], SpriteSheet> = { intro: INTRO_SHEET, walk: WALK_SHEET, exitBridge: EXIT_BRIDGE_SHEET, ahaBridge: AHA_BRIDGE_SHEET, aha: AHA_SHEET };

test('the one-clock Animated graph shows exactly one layer, on the timeline\'s frame, for every frame of every ending', () => {
  for (const plan of [null, ...ALL_PLANS]) {
    const v = plan ? endingValues(plan) : WAITING;
    for (let f = 0; f < (plan ? plan.content + AHA_FRAMES + INTRO_FRAMES + 5 : WALK_START + 3 * LOOP_FRAMES); f++) {
      const g = graphFrame(f, v);
      const want = shownAt(f, plan);
      for (const layer of LAYERS) assert.ok(g[layer].on === 0 || g[layer].on === 1, `${layer} opacity is 0 or 1`);
      const on = LAYERS.filter((l) => g[l].on === 1);
      assert.deepEqual(on, [want.layer], `frame ${f} of ${JSON.stringify(plan)}`);
      const frames = SHEET_OF[want.layer].frames;
      assert.equal(Math.min(frames - 1, Math.max(0, g[want.layer].frame)), want.frame, `cell at frame ${f} of ${JSON.stringify(plan)}`);
    }
  }
});

test('an ending never cuts a pose short and always arrives ahead of the clock', () => {
  for (let ms = 0; ms < 20_000; ms += 7) {
    const earliest = earliestEnd(ms);
    assert.ok(earliest * FRAME_MS >= MIN_SHOW_MS, 'at least 0.6 s on screen');
    assert.ok(earliest >= Math.floor(ms / FRAME_MS) + LEAD_FRAMES, 'handed over at least two frames ahead');
    for (const outcome of ['result', 'error'] as const) {
      const plan = planEnding(earliest, outcome);
      assert.ok(Number.isInteger(plan.start) && plan.start >= earliest);
      // Walking: he finishes his step to a gate frame (at most GATE_EVERY - 1 more frames), then its own in-betweens.
      if (plan.start > WALK_START) {
        const gateFrame = shownAt(plan.start - 1, plan);
        assert.equal(gateFrame.layer, 'walk');
        assert.equal(gateFrame.frame % GATE_EVERY, 0);
        assert.equal(plan.bridge, (gateFrame.frame / GATE_EVERY) * BRIDGE_FRAMES);
        assert.ok(plan.start - Math.max(earliest, WALK_START + 1) < GATE_EVERY);
        assert.equal(plan.content - plan.start, BRIDGE_FRAMES);
      }
      // From the answer to the first frame of the Aha or the lowering: at most 9 frames (375 ms).
      if (ms > 1500) assert.ok((plan.content - ms / FRAME_MS) * FRAME_MS <= (LEAD_FRAMES + GATE_EVERY - 1 + BRIDGE_FRAMES + 1) * FRAME_MS + 1e-9);
    }
  }
});

test('gentle exit: from the walk he lowers the glass from the top of the lift, one frame at a time, to the first', () => {
  const plan = planEnding(200, 'error');
  const seq = Array.from({ length: INTRO_FRAMES + 3 }, (_, i) => shownAt(plan.content + i, plan));
  assert.deepEqual(seq.slice(0, INTRO_FRAMES).map((s) => s.frame), Array.from({ length: INTRO_FRAMES }, (_, i) => INTRO_FRAMES - 1 - i));
  assert.ok(seq.every((s) => s.layer === 'intro'));
  assert.equal(seq[seq.length - 1].frame, 0);
});

test('fast error, still lifting: he turns round where he is (no repeated or skipped frame) and lowers it', () => {
  const earliest = Math.ceil(MIN_SHOW_MS / FRAME_MS);
  const plan = planEnding(earliest, 'error');
  assert.equal(plan.start, earliest);
  const seq = Array.from({ length: earliest + 2 }, (_, i) => shownAt(earliest - 3 + i, plan).frame);
  assert.deepEqual(seq.slice(0, 5), [earliest - 3, earliest - 2, earliest - 1, earliest - 2, earliest - 3]);
});

test('fast verdict: the lift finishes, then its in-betweens into the Aha', () => {
  const plan = planEnding(Math.ceil(MIN_SHOW_MS / FRAME_MS), 'result');
  assert.equal(plan.start, INTRO_FRAMES);
  assert.equal(plan.bridge, AHA_INTRO_BRIDGE);
  assert.deepEqual(shownAt(INTRO_FRAMES - 1, plan), { layer: 'intro', frame: INTRO_FRAMES - 1 });
  assert.deepEqual(shownAt(INTRO_FRAMES, plan), { layer: 'ahaBridge', frame: AHA_INTRO_BRIDGE });
  assert.deepEqual(shownAt(INTRO_FRAMES + 2, plan), { layer: 'aha', frame: 0 });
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

test('Android 60 fps samples of the clock: every frame shows, in order, for 2 or 3 samples (33 or 50 ms)', () => {
  // FrameBasedAnimationDriver: value = from + frames[k] * (to - from), frames precomputed at 60 fps, linear easing.
  const n = Math.round((CLOCK_FRAMES * FRAME_MS) / (1000 / 60));
  const held = new Map<number, number>();
  let last = -1;
  for (let k = 0; k <= Math.min(n, 60 * 30); k++) {
    const raw = frameIndex((k / n) * CLOCK_FRAMES);
    const f = Math.round(raw);
    assert.ok(Math.abs(raw - f) < 1e-9, 'a whole frame, to within float rounding');
    assert.ok(f === last || f === last + 1, `sample ${k}: frame ${f} after ${last}`);
    held.set(f, (held.get(f) ?? 0) + 1);
    last = f;
  }
  const counts = [...held.values()].slice(0, -1);
  assert.ok(counts.every((c) => c === 2 || c === 3));
  const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
  assert.ok(Math.abs(mean * (1000 / 60) - FRAME_MS) < 0.05, `mean hold ${mean * (1000 / 60)} ms`);
});

test('Android replay: every 60 fps sample of every ending shows exactly one whole pose, and each pose for 2-3 samples', () => {
  const n = Math.round((CLOCK_FRAMES * FRAME_MS) / (1000 / 60));
  for (const plan of ALL_PLANS.filter((_, i) => i % 3 === 0)) {
    const v = endingValues(plan);
    let prev = '';
    let run = 0;
    const end = Math.ceil(((plan.content + AHA_FRAMES) * FRAME_MS) / (1000 / 60));
    for (let k = 0; k <= end; k++) {
      const f = frameIndex((k / n) * CLOCK_FRAMES); // float residue and all, as the UI thread computes it
      const g = graphFrame(f, v);
      const on = LAYERS.filter((l) => Math.abs(g[l].on - 1) < 1e-9);
      assert.equal(on.length, 1, `sample ${k} of ${JSON.stringify(plan)}`);
      assert.ok(LAYERS.every((l) => Math.abs(g[l].on) < 1e-9 || Math.abs(g[l].on - 1) < 1e-9), 'never part visible');
      const want = shownAt(Math.round(f), plan);
      assert.equal(on[0], want.layer);
      const key = `${want.layer}:${want.frame}`;
      if (key === prev) run++;
      else {
        if (prev && k < end - 3 && !prev.startsWith('aha:22') && !prev.startsWith('intro:0')) assert.ok(run === 2 || run === 3, `${prev} held ${run} samples`);
        prev = key;
        run = 1;
      }
    }
  }
});

test('cell tables land exactly on a cell, snapped to device pixels, for every sheet', () => {
  const ratio = 2.75; // Gopi's phone class: 1080 px wide at 392.7 dp
  const snap = (v: number) => Math.round(v * ratio) / ratio;
  const scale = 0.6318;
  for (const sheet of SHEETS) {
    const x = cellTable(sheet, 'x', scale, sheet.frames, snap);
    const y = cellTable(sheet, 'y', scale, sheet.frames, snap);
    for (let f = 0; f < sheet.frames; f++) {
      const cell = cellOffset(sheet, f);
      assert.ok(Math.abs(interpolate(x, f) - snap(cell.x * scale)) < 1e-9);
      assert.ok(Math.abs(interpolate(y, f) - snap(cell.y * scale)) < 1e-9);
      const px = interpolate(x, f) * ratio;
      assert.ok(Math.abs(px - Math.round(px)) < 1e-6, 'whole device pixels');
    }
    assert.deepEqual(cellOffset(sheet, 0), { x: -GUTTER, y: -GUTTER });
  }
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
  const plan = planEnding(earliestEnd(5000), 'result');
  assert.equal(sheetAt(plan), plan.content * FRAME_MS + SHEET_DELAY_MS.result);
  const error = planEnding(earliestEnd(5000), 'error');
  assert.equal(sheetAt(error), error.content * FRAME_MS + SHEET_DELAY_MS.error);
});

test('pill: the short steps stay on one line; only the long wait may use two', () => {
  assert.equal(statusLines(readingStatus(0)), 1);
  assert.equal(statusLines(readingStatus(2500)), 1);
  assert.equal(statusLines(readingStatus(5000)), 1);
  assert.equal(statusLines(readingStatus(9000)), 2);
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
