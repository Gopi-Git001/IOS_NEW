import type { Outcome } from '../lib/readingTimeline';

/** The clips are 270 x 340 px: the mascot with room for the raised arm in the Aha. */
export const READING_ASPECT = 270 / 340;

export type ReadingMascotProps = {
  /** Height in points; the width follows the clips' shape. */
  height: number;
  /** performance.now() when the reading screen appeared. */
  startedAt: number;
  /** performance.now() when the ending starts (see exitAt in readingTimeline), or null while waiting. */
  exitAt: number | null;
  outcome: Outcome;
  bottom: number;
  left: number;
};
