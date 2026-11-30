// Web: the same reading mascot as phones (ReadingMascot.tsx), played by the browser as animated WebP <img>s.
// Browsers can't step an <img> a frame at a time, so the web follows the same timeline (lib/readingTimeline.ts)
// clip by clip: each clip starts when it's mounted, dissolves are opacity, and on an error the glass-down ending
// is a still of the opening pose instead of the intro played backwards.
import { createElement, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { type Clip, mascotLayers } from '../lib/readingTimeline';
import { mint } from '../theme';
import { useReducedMotionSetting } from './CrystalVerdict';
import { READING_ASPECT, type ReadingMascotProps } from './readingMascotShared';

// On the web, Expo resolves a require()d image to { uri, width, height }.
const uriOf = (mod: unknown) => (typeof mod === 'string' ? mod : (mod as { uri?: string } | null)?.uri ?? '');

const sources = {
  intro: uriOf(require('../../assets/reading/reading-intro.webp')),
  loop: uriOf(require('../../assets/reading/reading-loop.webp')),
  outro: uriOf(require('../../assets/reading/reading-outro.webp')),
  rest: uriOf(require('../../assets/reading/reading-still-rest.webp')),
  still: uriOf(require('../../assets/reading/reading-still-reading.webp')),
};
type Shown = 'intro' | 'loop' | 'outro' | 'rest';
const shownFor = (clip: Clip): Shown => (clip === 'reverse' ? 'rest' : clip);

// Browsers share one animation clock per image URL, so each play gets its own URL and starts at its first frame.
let plays = 0;

export function ReadingMascot({ height, startedAt, exitAt, outcome, bottom, left }: ReadingMascotProps) {
  const reduced = useReducedMotionSetting();
  const width = height * READING_ASPECT;
  const play = useRef(++plays).current;
  const [layers, setLayers] = useState<{ clip: Shown; opacity: number }[]>([{ clip: 'intro', opacity: 1 }]);
  const timing = useRef({ startedAt, exitAt, outcome });
  timing.current = { startedAt, exitAt, outcome };

  // Fetch the later clips now, so the loop and the Aha don't blink in empty while they download.
  useEffect(() => {
    for (const clip of ['loop', 'outro'] as const) new window.Image().src = `${sources[clip]}?play=${play}`;
    new window.Image().src = sources.rest;
  }, [play]);

  useEffect(() => {
    if (reduced !== false) return;
    let raf = 0;
    let shown = '';
    const frame = () => {
      const { startedAt: s, exitAt: e, outcome: o } = timing.current;
      const next = mascotLayers(performance.now() - s, e === null ? null : e - s, o).map((l) => ({ clip: shownFor(l.clip), opacity: l.opacity }));
      const key = next.map((l) => `${l.clip}:${l.opacity.toFixed(2)}`).join('|');
      if (key !== shown) {
        shown = key;
        setLayers(next);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [reduced]);

  const drawn = reduced ? [{ clip: 'still' as const, opacity: 1 }] : layers;
  return (
    <View style={[styles.box, { width, height, bottom, left }]} pointerEvents="none" aria-hidden>
      <View style={[styles.shadow, { width: width * 0.5, left: width * 0.26, bottom: height * 0.012 }]} />
      {drawn.map((l) =>
        createElement('img', {
          key: l.clip,
          src: l.clip === 'still' || l.clip === 'rest' ? sources[l.clip] : `${sources[l.clip]}?play=${play}`,
          alt: '',
          draggable: false,
          style: { position: 'absolute', left: 0, top: 0, width, height, objectFit: 'contain', opacity: l.opacity },
        }),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { position: 'absolute' },
  shadow: { position: 'absolute', height: 10, borderRadius: 5, backgroundColor: mint.shadowStrong, boxShadow: `0px 0px 8px 2px ${mint.shadowStrong}` },
});
