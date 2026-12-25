import { getNoiseBuffers } from './noise.js';
import { clamp, lerp, type Rng } from './prng.js';
import type { PlayOptions, SoundName } from './types.js';

export interface NormalizedPlayParams {
  volume: number;
  pitch: number;
  intensity: number;
  variation: number;
}

export function normalizePlayParams(options?: PlayOptions): NormalizedPlayParams {
  return {
    volume: clamp(options?.volume ?? 0.8, 0, 1),
    pitch: clamp(options?.pitch ?? 1.0, 0.25, 4.0),
    intensity: clamp(options?.intensity ?? 0.6, 0, 1),
    variation: clamp(options?.variation ?? 0.5, 0, 1),
  };
}

function safeFreq(freq: number, sampleRate: number): number {
  const maxFreq = Math.max(100, sampleRate * 0.46);
  return clamp(freq, 24, maxFreq);
}

/**
 * Returns the nominal duration in seconds for a sound at the given intensity and pitch.
 */
export function estimateDuration(
  sound: SoundName,
  options?: Pick<PlayOptions, 'intensity' | 'pitch'>,
): number {
  const intensity = clamp(options?.intensity ?? 0.6, 0, 1);
  const pitch = clamp(options?.pitch ?? 1.0, 0.25, 4.0);
  // Higher pitch slightly tightens envelope; lower pitch stretches slightly
  const pitchTimeScale = clamp(Math.pow(1 / pitch, 0.2), 0.78, 1.28);

  let base: number;
  switch (sound) {
    case 'pop':
      base = lerp(0.085, 0.165, intensity);
      break;
    case 'squish':
      base = lerp(0.15, 0.30, intensity);
      break;
    case 'click':
      base = lerp(0.032, 0.068, intensity);
      break;
    case 'peel':
      base = lerp(0.20, 0.38, intensity);
      break;
    case 'drip':
      base = lerp(0.085, 0.16, intensity);
      break;
    case 'bubble':
      base = lerp(0.068, 0.135, intensity);
      break;
  }

  return Number((base * pitchTimeScale).toFixed(4));
}

/**
 * Synthesizes one of the 6 tactile sounds into `destination`, returning its exact duration.
 */
export function triggerVoice(
  ctx: BaseAudioContext,
  destination: AudioNode,
  sound: SoundName,
  startTime: number,
  params: NormalizedPlayParams,
  rng: Rng,
): number {
  const sr = ctx.sampleRate;
  const noise = getNoiseBuffers(ctx);
  const { volume, pitch, intensity, variation } = params;

  const pJit = rng.jitter(0.1, variation);
  const fJit = rng.jitter(0.12, variation);
  const tJit = rng.jitter(0.08, variation);

  const nominalDuration = estimateDuration(sound, { intensity, pitch });
  const duration = Math.max(0.025, nominalDuration * tJit);

  const voiceGain = ctx.createGain();
  voiceGain.gain.setValueAtTime(volume, startTime);
  voiceGain.connect(destination);

  switch (sound) {
    case 'pop': {
      // Layer 1: Low-mid resonant body drop
      const bodyDur = duration * 0.62;
      const bodyOsc = ctx.createOscillator();
      bodyOsc.type = 'sine';
      bodyOsc.frequency.setValueAtTime(
        safeFreq(lerp(240, 155, intensity) * pitch * pJit, sr),
        startTime,
      );
      bodyOsc.frequency.exponentialRampToValueAtTime(
        safeFreq(lerp(95, 52, intensity) * pitch * pJit, sr),
        startTime + bodyDur,
      );

      const bodyGain = ctx.createGain();
      bodyGain.gain.setValueAtTime(0.0001, startTime);
      bodyGain.gain.linearRampToValueAtTime(lerp(0.32, 0.56, intensity), startTime + 0.004);
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, startTime + bodyDur);
      bodyGain.gain.linearRampToValueAtTime(0, startTime + bodyDur + 0.004);

      bodyOsc.connect(bodyGain);
      bodyGain.connect(voiceGain);
      bodyOsc.start(startTime);
      bodyOsc.stop(startTime + bodyDur + 0.008);

      // Layer 2: Upward suction-release cavity snap
      const snapStart = startTime + 0.002;
      const snapDur = Math.min(duration * 0.42, 0.048);
      const snapOsc = ctx.createOscillator();
      snapOsc.type = 'sine';
      snapOsc.frequency.setValueAtTime(
        safeFreq(lerp(360, 260, intensity) * pitch * pJit, sr),
        snapStart,
      );
      snapOsc.frequency.exponentialRampToValueAtTime(
        safeFreq(lerp(1050, 740, intensity) * pitch * pJit, sr),
        snapStart + snapDur,
      );

      const snapGain = ctx.createGain();
      snapGain.gain.setValueAtTime(0.0001, snapStart);
      snapGain.gain.linearRampToValueAtTime(lerp(0.24, 0.4, intensity), snapStart + 0.003);
      snapGain.gain.exponentialRampToValueAtTime(0.0001, snapStart + snapDur + 0.01);
      snapGain.gain.linearRampToValueAtTime(0, snapStart + snapDur + 0.014);

      snapOsc.connect(snapGain);
      snapGain.connect(voiceGain);
      snapOsc.start(snapStart);
      snapOsc.stop(snapStart + snapDur + 0.018);

      // Layer 3: Crisp filtered air burst
      const burstSrc = ctx.createBufferSource();
      burstSrc.buffer = noise.pink;
      burstSrc.loop = true;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(safeFreq(2100 * pitch * fJit, sr), startTime);
      bp.frequency.exponentialRampToValueAtTime(
        safeFreq(950 * pitch * fJit, sr),
        startTime + duration * 0.85,
      );
      bp.Q.setValueAtTime(2.6, startTime);

      const burstGain = ctx.createGain();
      burstGain.gain.setValueAtTime(0.0001, startTime);
      burstGain.gain.linearRampToValueAtTime(lerp(0.22, 0.42, intensity), startTime + 0.004);
      burstGain.gain.exponentialRampToValueAtTime(0.0005, startTime + duration * 0.9);
      burstGain.gain.linearRampToValueAtTime(0, startTime + duration);

      burstSrc.connect(bp);
      bp.connect(burstGain);
      burstGain.connect(voiceGain);
      burstSrc.start(startTime, rng.range(0, 0.9));
      burstSrc.stop(startTime + duration + 0.005);
      break;
    }

    case 'squish': {
      // Layer 1: Wet viscous formant sweep (low-mid bandpass)
      const wetSrc1 = ctx.createBufferSource();
      wetSrc1.buffer = noise.crackle;
      wetSrc1.loop = true;

      const bp1 = ctx.createBiquadFilter();
      bp1.type = 'bandpass';
      bp1.frequency.setValueAtTime(safeFreq(380 * pitch * fJit, sr), startTime);
      bp1.frequency.exponentialRampToValueAtTime(
        safeFreq(lerp(900, 1450, intensity) * pitch * fJit, sr),
        startTime + duration * 0.42,
      );
      bp1.frequency.exponentialRampToValueAtTime(
        safeFreq(290 * pitch * fJit, sr),
        startTime + duration,
      );
      bp1.Q.setValueAtTime(lerp(3.2, 5.2, intensity), startTime);

      const g1 = ctx.createGain();
      g1.gain.setValueAtTime(0.0001, startTime);
      g1.gain.linearRampToValueAtTime(lerp(0.38, 0.62, intensity), startTime + duration * 0.16);
      g1.gain.exponentialRampToValueAtTime(0.0008, startTime + duration * 0.95);
      g1.gain.linearRampToValueAtTime(0, startTime + duration);

      wetSrc1.connect(bp1);
      bp1.connect(g1);
      g1.connect(voiceGain);
      wetSrc1.start(startTime, rng.range(0, 0.9));
      wetSrc1.stop(startTime + duration + 0.005);

      // Layer 2: Upper sticky formant sweep moving counter-phase
      const wetSrc2 = ctx.createBufferSource();
      wetSrc2.buffer = noise.pink;
      wetSrc2.loop = true;

      const bp2 = ctx.createBiquadFilter();
      bp2.type = 'bandpass';
      bp2.frequency.setValueAtTime(safeFreq(2100 * pitch * fJit, sr), startTime);
      bp2.frequency.exponentialRampToValueAtTime(
        safeFreq(780 * pitch * fJit, sr),
        startTime + duration * 0.65,
      );
      bp2.frequency.exponentialRampToValueAtTime(
        safeFreq(1350 * pitch * fJit, sr),
        startTime + duration,
      );
      bp2.Q.setValueAtTime(3.8, startTime);

      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, startTime);
      g2.gain.linearRampToValueAtTime(lerp(0.22, 0.38, intensity), startTime + duration * 0.12);
      g2.gain.exponentialRampToValueAtTime(0.0006, startTime + duration * 0.94);
      g2.gain.linearRampToValueAtTime(0, startTime + duration);

      wetSrc2.connect(bp2);
      bp2.connect(g2);
      g2.connect(voiceGain);
      wetSrc2.start(startTime, rng.range(0, 0.9));
      wetSrc2.stop(startTime + duration + 0.005);

      // Layer 3: Soft rubbery sub-wobble
      const wobOsc = ctx.createOscillator();
      wobOsc.type = 'sine';
      wobOsc.frequency.setValueAtTime(safeFreq(135 * pitch * pJit, sr), startTime);
      wobOsc.frequency.exponentialRampToValueAtTime(
        safeFreq(78 * pitch * pJit, sr),
        startTime + duration * 0.85,
      );

      const wobGain = ctx.createGain();
      wobGain.gain.setValueAtTime(0.0001, startTime);
      wobGain.gain.linearRampToValueAtTime(lerp(0.16, 0.28, intensity), startTime + 0.015);
      wobGain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration * 0.9);
      wobGain.gain.linearRampToValueAtTime(0, startTime + duration);

      wobOsc.connect(wobGain);
      wobGain.connect(voiceGain);
      wobOsc.start(startTime);
      wobOsc.stop(startTime + duration + 0.005);
      break;
    }

    case 'click': {
      // Layer 1: High-passed crisp tactile snap impulse
      const snapDur = Math.min(duration * 0.45, 0.022);
      const snapSrc = ctx.createBufferSource();
      snapSrc.buffer = noise.white;
      snapSrc.loop = true;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(safeFreq(2400 * pitch * fJit, sr), startTime);
      hp.Q.setValueAtTime(1.4, startTime);

      const snapGain = ctx.createGain();
      snapGain.gain.setValueAtTime(0.0001, startTime);
      snapGain.gain.linearRampToValueAtTime(lerp(0.36, 0.62, intensity), startTime + 0.0015);
      snapGain.gain.exponentialRampToValueAtTime(0.0005, startTime + snapDur);
      snapGain.gain.linearRampToValueAtTime(0, startTime + snapDur + 0.003);

      snapSrc.connect(hp);
      hp.connect(snapGain);
      snapGain.connect(voiceGain);
      snapSrc.start(startTime, rng.range(0, 0.9));
      snapSrc.stop(startTime + snapDur + 0.005);

      // Layer 2: Damped mechanical housing ping
      const pingOsc = ctx.createOscillator();
      pingOsc.type = 'triangle';
      pingOsc.frequency.setValueAtTime(
        safeFreq(lerp(2400, 1750, intensity) * pitch * pJit, sr),
        startTime,
      );
      pingOsc.frequency.exponentialRampToValueAtTime(
        safeFreq(lerp(1350, 950, intensity) * pitch * pJit, sr),
        startTime + duration * 0.75,
      );

      const pingGain = ctx.createGain();
      pingGain.gain.setValueAtTime(0.0001, startTime);
      pingGain.gain.linearRampToValueAtTime(lerp(0.22, 0.36, intensity), startTime + 0.0015);
      pingGain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration * 0.85);
      pingGain.gain.linearRampToValueAtTime(0, startTime + duration);

      pingOsc.connect(pingGain);
      pingGain.connect(voiceGain);
      pingOsc.start(startTime);
      pingOsc.stop(startTime + duration + 0.004);

      // Layer 3: Subtle switch bottom-out thock
      const thockDur = duration * 0.8;
      const thockOsc = ctx.createOscillator();
      thockOsc.type = 'sine';
      thockOsc.frequency.setValueAtTime(safeFreq(310 * pitch * pJit, sr), startTime + 0.003);
      thockOsc.frequency.exponentialRampToValueAtTime(
        safeFreq(125 * pitch * pJit, sr),
        startTime + thockDur,
      );

      const thockGain = ctx.createGain();
      thockGain.gain.setValueAtTime(0.0001, startTime + 0.003);
      thockGain.gain.linearRampToValueAtTime(lerp(0.18, 0.35, intensity), startTime + 0.006);
      thockGain.gain.exponentialRampToValueAtTime(0.0001, startTime + thockDur);
      thockGain.gain.linearRampToValueAtTime(0, startTime + thockDur + 0.004);

      thockOsc.connect(thockGain);
      thockGain.connect(voiceGain);
      thockOsc.start(startTime + 0.003);
      thockOsc.stop(startTime + thockDur + 0.006);
      break;
    }

    case 'peel': {
      // Layer 1: Adhesive tear / sticker peel filtered crackle with rising pitch
      const tearSrc = ctx.createBufferSource();
      tearSrc.buffer = noise.crackle;
      tearSrc.loop = true;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(safeFreq(1150 * pitch * fJit, sr), startTime);
      bp.frequency.exponentialRampToValueAtTime(
        safeFreq(lerp(2800, 4200, intensity) * pitch * fJit, sr),
        startTime + duration * 0.82,
      );
      bp.frequency.exponentialRampToValueAtTime(
        safeFreq(1700 * pitch * fJit, sr),
        startTime + duration,
      );
      bp.Q.setValueAtTime(2.2, startTime);

      // Amplitude flutter LFO for micro-slip adhesive texture
      const flutterGain = ctx.createGain();
      flutterGain.gain.setValueAtTime(0.75, startTime);

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(lerp(22, 38, intensity) * rng.jitter(0.15, variation), startTime);
      const lfoDepth = ctx.createGain();
      lfoDepth.gain.setValueAtTime(0.24, startTime);
      lfo.connect(lfoDepth);
      lfoDepth.connect(flutterGain.gain);

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, startTime);
      envGain.gain.linearRampToValueAtTime(lerp(0.32, 0.52, intensity), startTime + duration * 0.14);
      envGain.gain.setValueAtTime(lerp(0.28, 0.48, intensity), startTime + duration * 0.78);
      envGain.gain.exponentialRampToValueAtTime(0.0008, startTime + duration * 0.96);
      envGain.gain.linearRampToValueAtTime(0, startTime + duration);

      tearSrc.connect(bp);
      bp.connect(flutterGain);
      flutterGain.connect(envGain);
      envGain.connect(voiceGain);

      tearSrc.start(startTime, rng.range(0, 0.8));
      tearSrc.stop(startTime + duration + 0.006);
      lfo.start(startTime);
      lfo.stop(startTime + duration + 0.006);

      // Layer 2: Soft papery sheen (high-band white noise)
      const sheenSrc = ctx.createBufferSource();
      sheenSrc.buffer = noise.white;
      sheenSrc.loop = true;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(safeFreq(3600 * pitch * fJit, sr), startTime);

      const sheenGain = ctx.createGain();
      sheenGain.gain.setValueAtTime(0.0001, startTime);
      sheenGain.gain.linearRampToValueAtTime(lerp(0.10, 0.22, intensity), startTime + duration * 0.2);
      sheenGain.gain.exponentialRampToValueAtTime(0.0005, startTime + duration * 0.94);
      sheenGain.gain.linearRampToValueAtTime(0, startTime + duration);

      sheenSrc.connect(hp);
      hp.connect(sheenGain);
      sheenGain.connect(voiceGain);
      sheenSrc.start(startTime, rng.range(0, 0.8));
      sheenSrc.stop(startTime + duration + 0.006);

      // Layer 3: Tiny release snap at the end of the peel
      const snapAt = startTime + duration * 0.84;
      const snapDur = Math.max(0.015, duration * 0.15);
      const relOsc = ctx.createOscillator();
      relOsc.type = 'sine';
      relOsc.frequency.setValueAtTime(safeFreq(720 * pitch * pJit, sr), snapAt);
      relOsc.frequency.exponentialRampToValueAtTime(
        safeFreq(1480 * pitch * pJit, sr),
        snapAt + snapDur,
      );

      const relGain = ctx.createGain();
      relGain.gain.setValueAtTime(0.0001, snapAt);
      relGain.gain.linearRampToValueAtTime(lerp(0.12, 0.22, intensity), snapAt + 0.003);
      relGain.gain.exponentialRampToValueAtTime(0.0001, snapAt + snapDur);
      relGain.gain.linearRampToValueAtTime(0, snapAt + snapDur + 0.003);

      relOsc.connect(relGain);
      relGain.connect(voiceGain);
      relOsc.start(snapAt);
      relOsc.stop(snapAt + snapDur + 0.005);
      break;
    }

    case 'drip': {
      // Layer 1: Minnaert-inspired resonant upward water droplet chirp
      const dropStart = startTime + 0.004;
      const dropDur = Math.max(0.04, duration - 0.004);
      const baseHz = lerp(620, 440, intensity) * pitch * pJit;
      const endHz = baseHz * lerp(2.35, 2.95, intensity);

      const dropOsc = ctx.createOscillator();
      dropOsc.type = 'sine';
      dropOsc.frequency.setValueAtTime(safeFreq(baseHz, sr), dropStart);
      dropOsc.frequency.exponentialRampToValueAtTime(
        safeFreq(endHz, sr),
        dropStart + dropDur * 0.72,
      );

      const dropGain = ctx.createGain();
      dropGain.gain.setValueAtTime(0.0001, dropStart);
      dropGain.gain.linearRampToValueAtTime(lerp(0.36, 0.56, intensity), dropStart + 0.005);
      dropGain.gain.exponentialRampToValueAtTime(0.0001, dropStart + dropDur * 0.94);
      dropGain.gain.linearRampToValueAtTime(0, dropStart + dropDur);

      dropOsc.connect(dropGain);
      dropGain.connect(voiceGain);
      dropOsc.start(dropStart);
      dropOsc.stop(dropStart + dropDur + 0.005);

      // Layer 2: Tiny initial surface-impact splash micro-burst
      const splashDur = Math.min(0.018, duration * 0.2);
      const splashSrc = ctx.createBufferSource();
      splashSrc.buffer = noise.white;
      splashSrc.loop = true;

      const splashBp = ctx.createBiquadFilter();
      splashBp.type = 'bandpass';
      splashBp.frequency.setValueAtTime(safeFreq(3100 * pitch * fJit, sr), startTime);
      splashBp.Q.setValueAtTime(2.5, startTime);

      const splashGain = ctx.createGain();
      splashGain.gain.setValueAtTime(0.0001, startTime);
      splashGain.gain.linearRampToValueAtTime(lerp(0.14, 0.26, intensity), startTime + 0.002);
      splashGain.gain.exponentialRampToValueAtTime(0.0005, startTime + splashDur);
      splashGain.gain.linearRampToValueAtTime(0, startTime + splashDur + 0.003);

      splashSrc.connect(splashBp);
      splashBp.connect(splashGain);
      splashGain.connect(voiceGain);
      splashSrc.start(startTime, rng.range(0, 0.9));
      splashSrc.stop(startTime + splashDur + 0.005);
      break;
    }

    case 'bubble': {
      // Layer 1: Bouncy resonant upward sine blip
      const f0 = lerp(420, 290, intensity) * pitch * pJit;
      const f1 = f0 * lerp(2.1, 2.7, intensity);

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(safeFreq(f0, sr), startTime);
      osc.frequency.exponentialRampToValueAtTime(safeFreq(f1, sr), startTime + duration * 0.82);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(lerp(0.36, 0.56, intensity), startTime + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration * 0.92);
      gain.gain.linearRampToValueAtTime(0, startTime + duration);

      osc.connect(gain);
      gain.connect(voiceGain);
      osc.start(startTime);
      osc.stop(startTime + duration + 0.005);

      // Layer 2: Soft harmonic overtone for glossy soap-bubble character
      const harmOsc = ctx.createOscillator();
      harmOsc.type = 'sine';
      harmOsc.frequency.setValueAtTime(safeFreq(f0 * 2.02, sr), startTime);
      harmOsc.frequency.exponentialRampToValueAtTime(
        safeFreq(f1 * 2.02, sr),
        startTime + duration * 0.72,
      );

      const harmGain = ctx.createGain();
      harmGain.gain.setValueAtTime(0.0001, startTime);
      harmGain.gain.linearRampToValueAtTime(lerp(0.08, 0.16, intensity), startTime + 0.005);
      harmGain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration * 0.78);
      harmGain.gain.linearRampToValueAtTime(0, startTime + duration * 0.82);

      harmOsc.connect(harmGain);
      harmGain.connect(voiceGain);
      harmOsc.start(startTime);
      harmOsc.stop(startTime + duration * 0.85);

      // Layer 3: Airy high-band burst right at the end when the bubble pops
      const burstAt = startTime + duration * 0.65;
      const burstDur = Math.max(0.014, duration * 0.32);
      const burstSrc = ctx.createBufferSource();
      burstSrc.buffer = noise.white;
      burstSrc.loop = true;

      const burstBp = ctx.createBiquadFilter();
      burstBp.type = 'bandpass';
      burstBp.frequency.setValueAtTime(safeFreq(3800 * pitch * fJit, sr), burstAt);
      burstBp.Q.setValueAtTime(3.2, burstAt);

      const burstGain = ctx.createGain();
      burstGain.gain.setValueAtTime(0.0001, burstAt);
      burstGain.gain.linearRampToValueAtTime(lerp(0.14, 0.24, intensity), burstAt + 0.002);
      burstGain.gain.exponentialRampToValueAtTime(0.0005, burstAt + burstDur);
      burstGain.gain.linearRampToValueAtTime(0, burstAt + burstDur + 0.003);

      burstSrc.connect(burstBp);
      burstBp.connect(burstGain);
      burstGain.connect(voiceGain);
      burstSrc.start(burstAt, rng.range(0, 0.9));
      burstSrc.stop(burstAt + burstDur + 0.005);
      break;
    }
  }

  return duration;
}
