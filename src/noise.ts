import { createRng } from './prng.js';

export interface NoiseBuffers {
  white: AudioBuffer;
  pink: AudioBuffer;
  crackle: AudioBuffer;
}

const bufferCache = new WeakMap<BaseAudioContext, NoiseBuffers>();

/**
 * Returns deterministic, reusable noise buffers bound to a given BaseAudioContext.
 * Cached per context so repeated sound triggers do not reallocate buffers.
 */
export function getNoiseBuffers(ctx: BaseAudioContext): NoiseBuffers {
  const cached = bufferCache.get(ctx);
  if (cached) return cached;

  const sr = ctx.sampleRate;
  const rng = createRng(0x27d4eb2d);

  // 1. White noise (1.5s)
  const whiteLen = Math.max(1, Math.floor(sr * 1.5));
  const white = ctx.createBuffer(1, whiteLen, sr);
  const wOut = white.getChannelData(0);
  for (let i = 0; i < whiteLen; i++) {
    wOut[i] = rng.next() * 2 - 1;
  }

  // 2. Pink-ish noise (1.5s) via simple 3-stage Paul Kellet economy filter
  const pinkLen = Math.max(1, Math.floor(sr * 1.5));
  const pink = ctx.createBuffer(1, pinkLen, sr);
  const pOut = pink.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let peakPink = 1e-4;
  for (let i = 0; i < pinkLen; i++) {
    const w = rng.next() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.96300 * b1 + w * 0.2965164;
    b2 = 0.57000 * b2 + w * 1.0526913;
    const sample = b0 + b1 + b2 + w * 0.1848;
    pOut[i] = sample;
    const a = Math.abs(sample);
    if (a > peakPink) peakPink = a;
  }
  const pinkGain = 0.85 / peakPink;
  for (let i = 0; i < pinkLen; i++) {
    pOut[i] = (pOut[i] ?? 0) * pinkGain;
  }

  // 3. Textured crackle / micro-impulse buffer (1.5s) for peel & squish texture
  const crackleLen = Math.max(1, Math.floor(sr * 1.5));
  const crackle = ctx.createBuffer(1, crackleLen, sr);
  const cOut = crackle.getChannelData(0);
  for (let i = 0; i < crackleLen; i++) {
    cOut[i] = (rng.next() * 2 - 1) * 0.08;
  }
  const impulseCount = 90;
  for (let k = 0; k < impulseCount; k++) {
    const pos = Math.floor(rng.next() * Math.max(1, crackleLen - 128));
    const width = Math.max(4, Math.floor(sr * rng.range(0.0008, 0.0028)));
    const amp = rng.range(0.35, 0.9);
    const polarity = rng.next() > 0.5 ? 1 : -1;
    for (let j = 0; j < width && pos + j < crackleLen; j++) {
      const env = Math.sin((Math.PI * j) / width);
      const grain = (rng.next() * 2 - 1) * 0.55 + 0.45 * polarity;
      cOut[pos + j] = (cOut[pos + j] ?? 0) + env * env * amp * grain;
    }
  }
  let peakCrackle = 1e-4;
  for (let i = 0; i < crackleLen; i++) {
    const a = Math.abs(cOut[i] ?? 0);
    if (a > peakCrackle) peakCrackle = a;
  }
  const crackleGain = 0.85 / peakCrackle;
  for (let i = 0; i < crackleLen; i++) {
    cOut[i] = (cOut[i] ?? 0) * crackleGain;
  }

  const bank: NoiseBuffers = { white, pink, crackle };
  bufferCache.set(ctx, bank);
  return bank;
}
