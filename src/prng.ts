export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Multiplier around 1.0 scaled by variation in [0, 1], e.g. spread 0.1 -> [0.9, 1.1]. */
  jitter(spread: number, variation: number): number;
}

/** Normalize any finite number into an unsigned 32-bit integer seed. */
export function normalizeSeed(seed: number): number {
  if (!Number.isFinite(seed)) return 1;
  return (Math.trunc(seed) >>> 0) || 1;
}

/** Generate a non-zero 32-bit unsigned seed from Math.random(). */
export function randomSeed(): number {
  return ((Math.random() * 0xffffffff) >>> 0) || 1;
}

/** Mulberry32 deterministic PRNG. */
export function createRng(seed: number): Rng {
  let state = normalizeSeed(seed);

  function next(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  }

  function range(min: number, max: number): number {
    return min + next() * (max - min);
  }

  function jitter(spread: number, variation: number): number {
    const amt = spread * clamp(variation, 0, 1);
    return 1 + (next() * 2 - 1) * amt;
  }

  return { next, range, jitter };
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
