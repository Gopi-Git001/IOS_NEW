import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AHA_FRAME, DISSOLVE_MS, exitAt, INTRO_FRAMES, LOOP_FRAMES, MIN_SHOW_MS, mascotLayers, nextStatusAt, OUTRO_FRAMES,
  READING_FPS, readingStatus, revealDelay, SHEET_DELAY_MS,
} from './readingTimeline';

const frameMs = 1000 / READING_FPS;

test('waiting: the intro plays once, then the search loop repeats', () => {
  assert.deepEqual(mascotLayers(0, null, 'pending'), [{ clip: 'intro', frame: 0, opacity: 1 }]);
  assert.deepEqual(mascotLayers(22 * frameMs + 1, null, 'pending'), [{ clip: 'intro', frame: 22, opacity: 1 }]);
  assert.deepEqual(mascotLayers(INTRO_FRAMES * frameMs + 1, null, 'pending'), [{ clip: 'loop', frame: 0, opacity: 1 }]);
  const lap = (INTRO_FRAMES + LOOP_FRAMES) * frameMs + 1;
  assert.deepEqual(mascotLayers(lap, null, 'pending'), [{ clip: 'loop', frame: 0, opacity: 1 }]);
  assert.deepEqual(mascotLayers(lap - 2, null, 'pending'), [{ clip: 'loop', frame: LOOP_FRAMES - 1, opacity: 1 }]);
});

test('a slow answer keeps looping calmly (12 s)', () => {
  const l = mascotLayers(12000, null, 'pending');
  assert.equal(l.length, 1);
  assert.equal(l[0].clip, 'loop');
  assert.ok(l[0].frame >= 0 && l[0].frame < LOOP_FRAMES);
});

test('result: dissolve into the Aha, then the outro plays and holds on its last frame', () => {
  const exit = exitAt(5000);
  assert.equal(exit, 5000);
  const mid = mascotLayers(exit + DISSOLVE_MS / 2, exit, 'result');
  assert.equal(mid.length, 2);
  assert.equal(mid[0].clip, 'loop');
  assert.equal(mid[1].clip, 'outro');
  assert.ok(Math.abs(mid[0].opacity + mid[1].opacity - 1) < 1e-9);
  assert.deepEqual(mascotLayers(exit + DISSOLVE_MS + 1, exit, 'result'), [{ clip: 'outro', frame: 4, opacity: 1 }]);
  assert.deepEqual(mascotLayers(exit + 10_000, exit, 'result'), [{ clip: 'outro', frame: OUTRO_FRAMES - 1, opacity: 1 }]);
});

test('fast answer: skips the rest of the intro, but the mascot shows at least 0.6 s', () => {
  assert.equal(exitAt(200), MIN_SHOW_MS);
  const l = mascotLayers(MIN_SHOW_MS + DISSOLVE_MS / 2, exitAt(200), 'result');
  assert.equal(l[0].clip, 'intro');
  assert.equal(l[1].clip, 'outro');
  // The sheet waits for the minimum plus the Aha pose, not the whole intro.
  assert.equal(revealDelay(200, 'result'), MIN_SHOW_MS + SHEET_DELAY_MS.result - 200);
  assert.ok(revealDelay(1300, 'result') < 600);
});

test('normal answer: the sheet rises when the Aha pose is reached', () => {
  assert.equal(SHEET_DELAY_MS.result, Math.round((AHA_FRAME / READING_FPS) * 1000));
  assert.equal(revealDelay(5000, 'result'), SHEET_DELAY_MS.result);
  assert.equal(revealDelay(5000, 'error'), SHEET_DELAY_MS.error);
});

test('error: no Aha, the intro plays backwards from the top of the lift', () => {
  const exit = exitAt(4000);
  const end = mascotLayers(exit + DISSOLVE_MS + 1, exit, 'error');
  assert.equal(end.length, 1);
  assert.equal(end[0].clip, 'reverse');
  assert.equal(end[0].frame, INTRO_FRAMES - 1 - 4);
  assert.deepEqual(mascotLayers(exit + 5000, exit, 'error'), [{ clip: 'reverse', frame: 0, opacity: 1 }]);
  // An error during the intro lowers the glass from where it is.
  const early = exitAt(300);
  assert.equal(mascotLayers(early + DISSOLVE_MS + 1, early, 'error')[0].frame, Math.floor((early * READING_FPS) / 1000) - 4);
});

test('reduce motion: the sheet appears straight away', () => {
  assert.equal(revealDelay(3000, 'result', true), 0);
  assert.equal(revealDelay(100, 'error', true), 0);
});

test('status line steps on a timer, then the long-wait line from 8 s', () => {
  assert.equal(readingStatus(0), 'Reading the label');
  assert.equal(readingStatus(2500), 'Checking for added sugars');
  assert.equal(readingStatus(5000), 'Weighing the verdict');
  assert.equal(readingStatus(8000), 'Still reading. Long labels take a little longer.');
  assert.equal(readingStatus(60_000), 'Still reading. Long labels take a little longer.');
  assert.equal(nextStatusAt(0), 2000);
  assert.equal(nextStatusAt(7999), 8000);
  assert.equal(nextStatusAt(8000), null);
});
