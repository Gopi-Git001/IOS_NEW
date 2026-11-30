// Phones (Expo Go and native builds): the mascot while the label is being read, from Gopi's reference video.
// Three animated WebP clips (assets/reading/) are decoded a frame at a time with React Native Skia's
// AnimatedImage (decodeNextFrame), stepped on requestAnimationFrame like CrystalSwarmSkia.tsx, so no
// Reanimated is needed. Which frame to show comes from lib/readingTimeline.ts (shared with the web version).
// Decoration only: hidden from screen readers, never takes a tap, pauses in the background, and shows one still
// frame when the phone asks for reduced motion.
import { Canvas, Image as SkiaImage, Skia, useData, useImage, type SkAnimatedImage, type SkData, type SkImage } from '@shopify/react-native-skia';
import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { type Layer, mascotLayers } from '../lib/readingTimeline';
import { mint } from '../theme';
import { useReducedMotionSetting } from './CrystalVerdict';
import { READING_ASPECT, type ReadingMascotProps } from './readingMascotShared';

const sources = {
  intro: require('../../assets/reading/reading-intro.webp'),
  loop: require('../../assets/reading/reading-loop.webp'),
  outro: require('../../assets/reading/reading-outro.webp'),
  still: require('../../assets/reading/reading-still-reading.webp'),
};

/** Plays one clip forward a frame at a time; going back restarts it (the intro keeps its frames for playing backwards). */
class ClipPlayer {
  private anim: SkAnimatedImage | null = null;
  private at = 0;
  private kept: SkImage[] = [];
  constructor(private data: SkData, private keep: boolean) {}
  frame(i: number): SkImage | null {
    if (this.keep && this.kept[i]) return this.kept[i];
    if (!this.anim || i < this.at) {
      this.anim = Skia.AnimatedImage.MakeAnimatedImageFromEncoded(this.data);
      this.at = 0;
      if (this.keep) this.remember();
    }
    while (this.anim && this.at < i) {
      if (this.anim.decodeNextFrame() < 0) break;
      this.at++;
      if (this.keep) this.remember();
    }
    return this.anim?.getCurrentFrame() ?? null;
  }
  private remember() {
    const img = this.anim?.getCurrentFrame();
    if (img) this.kept[this.at] = img;
  }
}

type Drawn = { image: SkImage; opacity: number }[];

export function ReadingMascot({ height, startedAt, exitAt, outcome, bottom, left }: ReadingMascotProps) {
  const reduced = useReducedMotionSetting();
  const width = height * READING_ASPECT;
  const intro = useData(sources.intro);
  const loop = useData(sources.loop);
  const outro = useData(sources.outro);
  const still = useImage(sources.still);
  const [drawn, setDrawn] = useState<Drawn>([]);
  const timing = useRef({ startedAt, exitAt, outcome });
  timing.current = { startedAt, exitAt, outcome };

  useEffect(() => {
    if (reduced !== false || !intro || !loop || !outro) return;
    const players = { intro: new ClipPlayer(intro, true), loop: new ClipPlayer(loop, false), outro: new ClipPlayer(outro, false) };
    const imageFor = (l: Layer) => players[l.clip === 'reverse' ? 'intro' : l.clip].frame(l.frame);
    let raf = 0;
    let running = false;
    let shown = '';
    const frame = () => {
      if (!running) return;
      const { startedAt: s, exitAt: e, outcome: o } = timing.current;
      const layers = mascotLayers(performance.now() - s, e === null ? null : e - s, o);
      const key = layers.map((l) => `${l.clip}${l.frame}:${l.opacity.toFixed(2)}`).join('|');
      if (key !== shown) {
        shown = key;
        const next: Drawn = [];
        for (const l of layers) {
          const image = imageFor(l);
          if (image) next.push({ image, opacity: l.opacity });
        }
        if (next.length) setDrawn(next);
      }
      raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (running) return;
      running = true;
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
    };
    if (AppState.currentState === 'active') start();
    const sub = AppState.addEventListener('change', (s) => (s === 'active' ? start() : stop()));
    return () => {
      stop();
      sub.remove();
    };
  }, [reduced, intro, loop, outro]);

  const images: Drawn = reduced ? (still ? [{ image: still, opacity: 1 }] : []) : drawn;
  return (
    <View style={[styles.box, { width, height, bottom, left }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.shadow, { width: width * 0.5, left: width * 0.26, bottom: height * 0.012 }]} />
      <Canvas style={{ width, height }}>
        {images.map((d, i) => (
          <SkiaImage key={i} image={d.image} x={0} y={0} width={width} height={height} fit="contain" opacity={d.opacity} />
        ))}
      </Canvas>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { position: 'absolute' },
  // Soft contact shadow under the shoes, like the Character's.
  shadow: { position: 'absolute', height: 10, borderRadius: 5, backgroundColor: mint.shadowStrong, boxShadow: `0px 0px 8px 2px ${mint.shadowStrong}` },
});
