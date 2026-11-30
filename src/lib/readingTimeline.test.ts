import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AHA_START, cellOffset, cellTable, CLOCK_FRAMES, CLOCK_OFFSET, endingShownFrame, endingValues, FRAME_MS,
  frameAt, frameIndex, graphFrame, GUTTER, IDLE_FROM, interpolate, LAST_FRAME, LEAD_FRAMES, nextStatusAt, outcomeOf, PARTS,
  PEER_END, planEnding, READING_FPS, readingStatus, REST_FRAMES, sheetFrame, SHEETS, shownAt, statusLines, STILL_FRAME,
  VIDEO_FRAMES, WAITING, waitingFrame, type EndingPlan,
} from './readingTimeline';
import { combine } from './combine';

test('24 fps: the reference video at its own speed, every frame of it, each real', () => {
  assert.equal(READING_FPS, 24);
  assert.equal(FRAME_MS, 1000 / 24);
  // A 60 Hz sample is 0.4 frame: samples fall at 5 phases, and the clock starts half a phase in.
  assert.equal(CLOCK_OFFSET, 0.1);
  // The sheets hold video frames 0..144 in order, each once.
  let next = 0;
  for (const { sheet, first } of PARTS) {
    assert.equal(first, next);
    next += sheet.frames;
  }
  assert.equal(next, VIDEO_FRAMES);
  assert.ok(STILL_FRAME >= 0 && STILL_FRAME < PARTS[0].sheet.frames);
  assert.ok(CLOCK_FRAMES * FRAME_MS >= 60_000, 'the clock outlasts any scan');
});

test('the sheets fit their grids and stay within 2048 px (a phone GPU texture limit)', () => {
  for (const sheet of SHEETS) {
    const rows = Math.ceil(sheet.frames / sheet.cols);
    assert.deepEqual(sheet.size, [sheet.cols * sheet.cell[0], rows * sheet.cell[1]]);
    assert.ok(Math.max(...sheet.size) <= 2048);
    assert.deepEqual([sheet.box[2] - sheet.box[0] + 2 * GUTTER, sheet.box[3] - sheet.box[1] + 2 * GUTTER], [...sheet.cell]);
  }
});

test('waiting: the story plays forward from the shutter to the peer, then he rocks gently through its still end', () => {
  for (let f = 0; f <= PEER_END; f++) assert.equal(waitingFrame(f), f);
  const rock = Array.from({ length: 30 }, (_, i) => waitingFrame(PEER_END + i));
  assert.deepEqual(rock.slice(0, 13), [121, 120, 119, 118, 117, 116, 115, 114, 113, 112, 111, 110, 111]);
  for (let f = 0; f < 600; f++) {
    const a = waitingFrame(f);
    assert.ok(a >= 0 && a <= PEER_END);
    assert.equal(Math.abs(waitingFrame(f + 1) - a), 1, 'one frame at a time, never a skip or a hold');
    if (f > PEER_END) assert.ok(a >= IDLE_FROM, 'rocks only where he stands still');
  }
});

const ALL_PLANS: EndingPlan[] = [];
for (let earliest = LEAD_FRAMES; earliest < PEER_END + 80; earliest++) ALL_PLANS.push(planEnding(earliest, 'result'), planEnding(earliest, 'error'));

test('the one-clock Animated graph shows exactly one sheet, on the timeline\'s frame, for every frame of every ending', () => {
  for (const plan of [null, ...ALL_PLANS]) {
    const v = plan ? endingValues(plan) : WAITING;
    for (let f = 0; f < (plan ? sheetFrame(plan) + 40 : PEER_END + 100); f++) {
      const g = graphFrame(f, v);
      const want = shownAt(f, plan);
      assert.ok(Math.abs(g.frame - want) < 1e-9, `frame ${f} of ${JSON.stringify(plan)}`);
      for (const p of g.parts) assert.ok(p.on === 0 || p.on === 1, 'opacity is 0 or 1');
      const on = g.parts.flatMap((p, i) => (p.on === 1 ? [i] : []));
      assert.equal(on.length, 1);
      const part = PARTS[on[0]];
      assert.ok(want >= part.first && want < part.first + part.sheet.frames);
      assert.ok(Math.abs(g.parts[on[0]].cell - (want - part.first)) < 1e-9);
    }
  }
});

test('every ending plays the video forward from where he is: no skip, no step back, no warped pose', () => {
  for (const plan of ALL_PLANS) {
    for (let f = plan.start; f < plan.start + 80; f++) {
      const step = shownAt(f, plan) - shownAt(f - 1, plan);
      // On the frame it takes over: the next frame (or, resting on the peer, the same one).
      assert.ok(step === 1 || (step === 0 && shownAt(f, plan) === plan.end), `${step} at ${f} of ${JSON.stringify(plan)}`);
    }
    assert.equal(shownAt(plan.start + 200, plan), plan.outcome === 'result' ? LAST_FRAME : PEER_END);
    // The Aha only ever follows the peer's last frame, as in the video.
    if (plan.outcome === 'result') assert.equal(shownAt(endingShownFrame(plan) - 1, plan), PEER_END);
    assert.equal(shownAt(endingShownFrame(plan), plan), plan.outcome === 'result' ? AHA_START : PEER_END);
  }
});

test('the sheet rises only once he is still: on the Aha\'s last frame, or resting puzzled on the peer', () => {
  for (const plan of ALL_PLANS) {
    const at = sheetFrame(plan);
    const rest = plan.outcome === 'result' ? LAST_FRAME : PEER_END;
    // He has been on his last pose for REST_FRAMES frames when the sheet rises, and never moves again.
    for (let f = at - REST_FRAMES; f <= at + 20; f++) assert.equal(shownAt(f, plan), rest);
    if (plan.outcome === 'result') assert.equal(shownAt(at - REST_FRAMES - 1, plan), LAST_FRAME - 1, 'and not longer: no dead time');
  }
});

test('timing: whenever the answer comes, the ending follows the story without a gap and soon after it', () => {
  for (let ms = 0; ms < 20_000; ms += 7) {
    const earliest = frameAt(ms) + LEAD_FRAMES;
    for (const outcome of ['result', 'error'] as const) {
      const plan = planEnding(earliest, outcome);
      assert.ok(plan.start >= earliest, 'handed to the UI thread ahead of the clock');
      const shown = endingShownFrame(plan) * FRAME_MS;
      if (ms < (PEER_END - LEAD_FRAMES) * FRAME_MS) {
        // During the story: the ending shows the moment the story reaches it (6.05 s for an error, 6.1 s an Aha).
        assert.equal(shown, (outcome === 'result' ? AHA_START : PEER_END) * FRAME_MS);
      } else {
        // While he rocks: at most half a rock (11 frames) plus the hand-over.
        assert.ok(shown - ms <= (LEAD_FRAMES + 1 + 11 + 1) * FRAME_MS, `${outcome} at ${ms}: ${shown}`);
      }
    }
  }
  assert.equal(sheetFrame(planEnding(10, 'result')) * FRAME_MS, (LAST_FRAME + REST_FRAMES) * FRAME_MS);
  assert.equal(sheetFrame(planEnding(10, 'error')) * FRAME_MS, (PEER_END + REST_FRAMES) * FRAME_MS);
});

/** Android's FrameBasedAnimationDriver: JS precomputes the timing's samples at 60 fps and the UI thread plays them. */
function androidSamples(count: number) {
  const numFrames = Math.round((CLOCK_FRAMES * FRAME_MS) / (1000 / 60));
  const from = CLOCK_OFFSET;
  const to = CLOCK_FRAMES + CLOCK_OFFSET;
  return Array.from({ length: count }, (_, k) => from + (k / numFrames) * (to - from));
}

test('Android 60 fps samples of the clock: every frame shows, in order, for 2 or 3 samples in turn (33 / 50 ms)', () => {
  const samples = androidSamples(60 * 60);
  const held = new Map<number, number>();
  let last = 0;
  for (const x of samples) {
    const f = frameIndex(x);
    assert.ok(Math.abs(f - Math.round(f)) < 1e-9, 'a whole frame, to within float rounding');
    assert.ok(Math.round(f) === last || Math.round(f) === last + 1);
    last = Math.round(f);
    held.set(last, (held.get(last) ?? 0) + 1);
  }
  const counts = [...held.values()].slice(0, -1);
  assert.ok(counts.every((c) => c === 2 || c === 3), `holds ${[...new Set(counts)]}`);
  // Never two short or three long holds in a row: 3, 2, 3, 2 ... (5 samples per 2 frames).
  for (let i = 0; i + 1 < counts.length; i++) assert.equal(counts[i] + counts[i + 1], 5);
  const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
  assert.ok(Math.abs(mean * (1000 / 60) - FRAME_MS) < 0.05, `mean hold ${mean * (1000 / 60)} ms`);
  // 120 Hz: the driver's samples stay at 60 fps, each on 2 refreshes, so frames hold 4 or 6 refreshes (5 on average).
  const at120 = new Map<number, number>();
  for (let r = 0; r < 120 * 30; r++) {
    const f = Math.round(frameIndex(samples[Math.floor(r / 2)]));
    at120.set(f, (at120.get(f) ?? 0) + 1);
  }
  const c120 = [...at120.values()].slice(1, -1);
  assert.ok(c120.every((c) => c === 4 || c === 6), `holds ${[...new Set(c120)]}`);
  assert.ok(Math.abs(c120.reduce((a, b) => a + b, 0) / c120.length - 5) < 0.01);
});

test('Android replay: every 60 fps sample of every ending shows exactly one whole real frame, each for 2 or 3 samples', () => {
  const samples = androidSamples(60 * 20);
  for (const plan of ALL_PLANS.filter((_, i) => i % 3 === 0)) {
    const v = endingValues(plan);
    let prev = -1;
    let run = 0;
    for (let k = 0; k < samples.length; k++) {
      const f = frameIndex(samples[k]); // float residue and all, as the UI thread computes it
      const g = graphFrame(f, v);
      const on = g.parts.filter((p) => Math.abs(p.on - 1) < 1e-9);
      assert.equal(on.length, 1, `sample ${k} of ${JSON.stringify(plan)}`);
      assert.ok(g.parts.every((p) => Math.abs(p.on) < 1e-9 || Math.abs(p.on - 1) < 1e-9), 'never part visible');
      const frame = Math.round(g.frame);
      assert.ok(Math.abs(g.frame - frame) < 1e-9, 'a whole frame, to within float rounding');
      assert.equal(frame, shownAt(Math.round(f), plan));
      if (frame === prev) run++;
      else {
        if (prev >= 0) assert.ok(run === 2 || run === 3, `frame ${prev} held ${run} samples`);
        prev = frame;
        run = 1;
      }
      if (frame === plan.end) break;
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

test('outcomes: only a verdict gets the Aha; No verdict and errors end on the puzzled peer', () => {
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
