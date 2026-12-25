import { OfflineAudioContext as NodeOfflineAudioContext } from 'node-web-audio-api';
import { describe, expect, it } from 'vitest';
import {
  attachFirstGestureUnlock,
  createSatisfyingSfx,
  estimateDuration,
  renderSoundOffline,
  SOUND_NAMES,
  unlockAudioContext,
  type OfflineAudioContextConstructor,
  type SoundName,
} from '../src/index.js';

const OfflineCtor = NodeOfflineAudioContext as unknown as OfflineAudioContextConstructor;
const SAMPLE_RATE = 44100;

function analyzeBuffer(samples: Float32Array): {
  peak: number;
  rms: number;
  hasInvalid: boolean;
  firstActiveIdx: number;
  lastActiveIdx: number;
  zeroCrossings: number;
} {
  let peak = 0;
  let sumSq = 0;
  let hasInvalid = false;
  let firstActiveIdx = -1;
  let lastActiveIdx = -1;
  let zeroCrossings = 0;
  const threshold = 0.004; // ~ -48 dBFS

  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] ?? 0;
    if (!Number.isFinite(v)) {
      hasInvalid = true;
      continue;
    }
    const abs = Math.abs(v);
    if (abs > peak) peak = abs;
    sumSq += v * v;
    if (abs >= threshold) {
      if (firstActiveIdx === -1) firstActiveIdx = i;
      lastActiveIdx = i;
    }
    if (i > 0) {
      const prev = samples[i - 1] ?? 0;
      if ((prev >= 0 && v < 0) || (prev < 0 && v >= 0)) {
        zeroCrossings++;
      }
    }
  }

  return {
    peak,
    rms: Math.sqrt(sumSq / Math.max(1, samples.length)),
    hasInvalid,
    firstActiveIdx,
    lastActiveIdx,
    zeroCrossings,
  };
}

function maxAbsDiff(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let max = 0;
  for (let i = 0; i < len; i++) {
    const d = Math.abs((a[i] ?? 0) - (b[i] ?? 0));
    if (d > max) max = d;
  }
  return max;
}

describe('satisfying-sfx offline rendering', () => {
  for (const sound of SOUND_NAMES) {
    it(`${sound}: is audible, finite, does not clip, and has expected duration`, async () => {
      const sampleRate = SAMPLE_RATE;
      const padding = 0.12;
      const est = estimateDuration(sound, { intensity: 0.65, pitch: 1.0 });
      const totalFrames = Math.ceil((est * 1.15 + padding) * sampleRate);

      const ctx = new OfflineCtor(1, totalFrames, sampleRate);
      const sfx = createSatisfyingSfx({ context: ctx, volume: 0.9 });
      const result = sfx.play(sound, {
        volume: 0.9,
        pitch: 1.0,
        intensity: 0.65,
        variation: 0.5,
        seed: 12345,
        atTime: 0.01,
      });

      const buffer = await ctx.startRendering();
      const data = buffer.getChannelData(0);
      const stats = analyzeBuffer(data);

      // Finite & no clipping
      expect(stats.hasInvalid).toBe(false);
      expect(stats.peak).toBeLessThan(0.99);

      // Audible
      expect(stats.peak).toBeGreaterThan(0.05);
      expect(stats.rms).toBeGreaterThan(0.005);

      // Duration & envelope timing
      expect(stats.firstActiveIdx).toBeGreaterThanOrEqual(0);
      const activeStartSec = stats.firstActiveIdx / sampleRate;
      const activeEndSec = stats.lastActiveIdx / sampleRate;
      const activeSpanSec = activeEndSec - activeStartSec;

      expect(activeStartSec).toBeGreaterThanOrEqual(0.008);
      expect(activeStartSec).toBeLessThan(0.06);
      expect(activeSpanSec).toBeGreaterThan(result.duration * 0.35);
      expect(activeEndSec).toBeLessThan(result.startTime + result.duration + 0.06);

      // Trailing tail should decay to near-silence
      const tailStart = Math.min(
        data.length - 1,
        Math.floor((result.startTime + result.duration + 0.06) * sampleRate),
      );
      let tailPeak = 0;
      for (let i = tailStart; i < data.length; i++) {
        const a = Math.abs(data[i] ?? 0);
        if (a > tailPeak) tailPeak = a;
      }
      expect(tailPeak).toBeLessThan(0.01);
    });
  }

  it('does not clip even at maximum volume, maximum intensity, and high polyphony', async () => {
    const sampleRate = SAMPLE_RATE;
    const ctx = new OfflineCtor(1, Math.ceil(0.8 * sampleRate), sampleRate);
    const sfx = createSatisfyingSfx({ context: ctx, volume: 1.0 });

    // Stack all 6 sounds nearly simultaneously at max settings
    SOUND_NAMES.forEach((sound, idx) => {
      sfx.play(sound, {
        volume: 1.0,
        intensity: 1.0,
        pitch: 1.0,
        seed: 100 + idx,
        atTime: idx * 0.01,
      });
    });

    const buffer = await ctx.startRendering();
    const stats = analyzeBuffer(buffer.getChannelData(0));

    expect(stats.hasInvalid).toBe(false);
    expect(stats.peak).toBeGreaterThan(0.2);
    expect(stats.peak).toBeLessThan(1.0);
  });

  it('is bit-for-bit reproducible with the same seed and varies across different seeds', async () => {
    for (const sound of SOUND_NAMES) {
      const bufA = await renderSoundOffline(sound, {
        seed: 424242,
        intensity: 0.7,
        variation: 0.8,
        OfflineAudioContext: OfflineCtor,
      });
      const bufB = await renderSoundOffline(sound, {
        seed: 424242,
        intensity: 0.7,
        variation: 0.8,
        OfflineAudioContext: OfflineCtor,
      });
      const bufC = await renderSoundOffline(sound, {
        seed: 987654,
        intensity: 0.7,
        variation: 0.8,
        OfflineAudioContext: OfflineCtor,
      });

      const a = bufA.getChannelData(0);
      const b = bufB.getChannelData(0);
      const c = bufC.getChannelData(0);

      expect(a.length).toBe(b.length);
      expect(maxAbsDiff(a, b)).toBe(0);
      expect(maxAbsDiff(a, c)).toBeGreaterThan(0.02);
    }
  });

  it('responds predictably to pitch, intensity, volume, and mute controls', async () => {
    // Higher pitch should increase zero-crossing rate on tonal sounds
    const lowDrip = await renderSoundOffline('drip', {
      pitch: 0.6,
      variation: 0,
      seed: 7,
      OfflineAudioContext: OfflineCtor,
    });
    const highDrip = await renderSoundOffline('drip', {
      pitch: 1.8,
      variation: 0,
      seed: 7,
      OfflineAudioContext: OfflineCtor,
    });

    const lowStats = analyzeBuffer(lowDrip.getChannelData(0));
    const highStats = analyzeBuffer(highDrip.getChannelData(0));
    expect(highStats.zeroCrossings).toBeGreaterThan(lowStats.zeroCrossings);

    // Duration scales with intensity and varies across sound types
    expect(estimateDuration('click')).toBeLessThan(estimateDuration('peel'));
    expect(estimateDuration('pop', { intensity: 0.1 })).toBeLessThan(
      estimateDuration('pop', { intensity: 1.0 }),
    );

    // Muting produces silence
    const ctx = new OfflineCtor(1, Math.ceil(0.25 * SAMPLE_RATE), SAMPLE_RATE);
    const sfx = createSatisfyingSfx({ context: ctx, volume: 0.9 });
    sfx.setMuted(true);
    sfx.pop({ seed: 1, atTime: 0.02 });
    const mutedBuf = await ctx.startRendering();
    const mutedStats = analyzeBuffer(mutedBuf.getChannelData(0));
    expect(mutedStats.peak).toBeLessThan(0.001);
  });

  it('supports convenience methods for every sound', async () => {
    const ctx = new OfflineCtor(1, Math.ceil(0.5 * SAMPLE_RATE), SAMPLE_RATE);
    const sfx = createSatisfyingSfx({ context: ctx, seed: 99 });
    const methods: SoundName[] = ['pop', 'squish', 'click', 'peel', 'drip', 'bubble'];
    methods.forEach((m, i) => {
      const res = sfx[m]({ atTime: i * 0.05 });
      expect(res.sound).toBe(m);
      expect(res.duration).toBeGreaterThan(0);
    });
    const buf = await ctx.startRendering();
    expect(analyzeBuffer(buf.getChannelData(0)).peak).toBeGreaterThan(0.1);
  });
});

describe('iOS / mobile audio unlock helpers', () => {
  it('unlockAudioContext plays a 1-sample silent buffer and resumes a suspended context', async () => {
    let started = false;
    let resumed = false;
    let state: AudioContextState = 'suspended';

    const fakeCtx = {
      get state() {
        return state;
      },
      sampleRate: 44100,
      currentTime: 0,
      destination: {},
      createBuffer: () => ({}),
      createBufferSource: () => ({
        buffer: null,
        connect: () => {},
        start: () => {
          started = true;
        },
        stop: () => {},
      }),
      resume: async () => {
        resumed = true;
        state = 'running';
      },
    } as unknown as AudioContext;

    const ok = await unlockAudioContext(fakeCtx);
    expect(ok).toBe(true);
    expect(started).toBe(true);
    expect(resumed).toBe(true);
  });

  it('attachFirstGestureUnlock fires on first touchstart and detaches after unlocking', async () => {
    const target = new EventTarget();
    let calls = 0;

    const detach = attachFirstGestureUnlock(async () => {
      calls++;
      return true;
    }, target);

    target.dispatchEvent(new Event('touchstart'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    target.dispatchEvent(new Event('touchstart'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(calls).toBe(1);
    detach();
  });
});
