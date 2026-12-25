import { clamp, createRng, normalizeSeed, randomSeed } from './prng.js';
import type {
  OfflineAudioContextConstructor,
  OfflineRenderOptions,
  PlayOptions,
  PlayResult,
  SatisfyingSfx,
  SfxEngineOptions,
  SoundName,
} from './types.js';
import {
  attachFirstGestureUnlock,
  resolveAudioContextConstructor,
  unlockAudioContext,
} from './unlock.js';
import { estimateDuration, normalizePlayParams, triggerVoice } from './voices.js';

interface ActiveVoice {
  bus: GainNode;
  endTime: number;
}

interface MasterBus {
  input: GainNode;
  masterGain: GainNode;
  muteGain: GainNode;
}

function isLiveAudioContext(ctx: BaseAudioContext): ctx is AudioContext {
  return typeof (ctx as AudioContext).resume === 'function';
}

function createMasterBus(ctx: BaseAudioContext, initialVolume: number): MasterBus {
  const input = ctx.createGain();
  input.gain.setValueAtTime(1, 0);

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(clamp(initialVolume, 0, 1), 0);

  const muteGain = ctx.createGain();
  muteGain.gain.setValueAtTime(1, 0);

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.setValueAtTime(-10, 0);
  limiter.knee.setValueAtTime(8, 0);
  limiter.ratio.setValueAtTime(12, 0);
  limiter.attack.setValueAtTime(0.001, 0);
  limiter.release.setValueAtTime(0.08, 0);

  const ceiling = ctx.createGain();
  ceiling.gain.setValueAtTime(0.88, 0);

  input.connect(masterGain);
  masterGain.connect(muteGain);
  muteGain.connect(limiter);
  limiter.connect(ceiling);
  ceiling.connect(ctx.destination);

  return { input, masterGain, muteGain };
}

/**
 * Creates a zero-dependency Web Audio synthesizer for tactile UI & game SFX.
 * Works with a live browser AudioContext (created lazily on first use) or an
 * OfflineAudioContext passed via `options.context`.
 */
export function createSatisfyingSfx(options: SfxEngineOptions = {}): SatisfyingSfx {
  let ctx: BaseAudioContext | null = options.context ?? null;
  let ownedContext = false;
  let bus: MasterBus | null = null;
  let volume = clamp(options.volume ?? 0.85, 0, 1);
  let muted = false;
  const maxVoices = Math.max(1, Math.floor(options.maxVoices ?? 12));
  const activeVoices: ActiveVoice[] = [];

  const streamRng =
    options.seed !== undefined ? createRng(normalizeSeed(options.seed)) : null;

  function ensureContext(): BaseAudioContext {
    if (!ctx) {
      const Ctor = resolveAudioContextConstructor();
      if (!Ctor) {
        throw new Error(
          'satisfying-sfx: Web Audio API is not available in this environment. Pass an AudioContext or OfflineAudioContext in options.context.',
        );
      }
      ctx = new Ctor();
      ownedContext = true;
    }

    if (!bus) {
      bus = createMasterBus(ctx, volume);
      if (muted) {
        bus.muteGain.gain.setValueAtTime(0, ctx.currentTime);
      }
    }

    return ctx;
  }

  function allocateVoiceBus(audioCtx: BaseAudioContext, startTime: number, duration: number): GainNode {
    // Prune finished voices
    for (let i = activeVoices.length - 1; i >= 0; i--) {
      const v = activeVoices[i];
      if (v && v.endTime <= startTime) {
        activeVoices.splice(i, 1);
      }
    }

    // Steal oldest voices if at polyphony limit
    while (activeVoices.length >= maxVoices) {
      const oldest = activeVoices.shift();
      if (oldest) {
        try {
          oldest.bus.gain.cancelScheduledValues(startTime);
          oldest.bus.gain.setTargetAtTime(0, startTime, 0.005);
        } catch {
          // Ignore already completed nodes
        }
      }
    }

    const voiceBus = audioCtx.createGain();
    voiceBus.gain.setValueAtTime(1, startTime);
    voiceBus.connect(bus!.input);

    activeVoices.push({
      bus: voiceBus,
      endTime: startTime + duration + 0.04,
    });

    return voiceBus;
  }

  function nextTriggerSeed(explicitSeed?: number): number {
    if (explicitSeed !== undefined) {
      return normalizeSeed(explicitSeed);
    }
    if (streamRng) {
      return normalizeSeed(Math.floor(streamRng.next() * 0xffffffff));
    }
    return randomSeed();
  }

  function play(sound: SoundName, playOptions?: PlayOptions): PlayResult {
    const audioCtx = ensureContext();

    if (isLiveAudioContext(audioCtx) && audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }

    const startTime =
      playOptions?.atTime !== undefined
        ? Math.max(0, playOptions.atTime)
        : audioCtx.currentTime;

    const params = normalizePlayParams(playOptions);
    const seed = nextTriggerSeed(playOptions?.seed);
    const rng = createRng(seed);

    const estDur = estimateDuration(sound, {
      intensity: params.intensity,
      pitch: params.pitch,
    });
    const voiceBus = allocateVoiceBus(audioCtx, startTime, estDur);
    const duration = triggerVoice(audioCtx, voiceBus, sound, startTime, params, rng);

    return {
      sound,
      startTime,
      duration,
      seed,
    };
  }

  async function unlock(): Promise<boolean> {
    const audioCtx = ensureContext();
    if (!isLiveAudioContext(audioCtx)) {
      return true;
    }
    return unlockAudioContext(audioCtx);
  }

  function attachUnlockListeners(target?: EventTarget): () => void {
    return attachFirstGestureUnlock(() => unlock(), target);
  }

  function setVolume(nextVolume: number): void {
    volume = clamp(nextVolume, 0, 1);
    if (ctx && bus) {
      bus.masterGain.gain.setTargetAtTime(volume, ctx.currentTime, 0.01);
    }
  }

  function setMuted(nextMuted: boolean): void {
    muted = Boolean(nextMuted);
    if (ctx && bus) {
      bus.muteGain.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.01);
    }
  }

  function getContext(): BaseAudioContext | null {
    return ctx;
  }

  async function dispose(): Promise<void> {
    activeVoices.length = 0;
    bus = null;
    if (ctx && ownedContext && isLiveAudioContext(ctx) && ctx.state !== 'closed') {
      await ctx.close();
    }
    ctx = null;
    ownedContext = false;
  }

  return {
    play,
    pop: (opts) => play('pop', opts),
    squish: (opts) => play('squish', opts),
    click: (opts) => play('click', opts),
    peel: (opts) => play('peel', opts),
    drip: (opts) => play('drip', opts),
    bubble: (opts) => play('bubble', opts),
    unlock,
    attachUnlockListeners,
    setVolume,
    setMuted,
    getContext,
    dispose,
  };
}

/**
 * Renders a single synthesized sound offline to an AudioBuffer.
 * Useful for deterministic testing, pre-baking buffers, or exporting waveforms.
 */
export async function renderSoundOffline(
  sound: SoundName,
  options: OfflineRenderOptions = {},
): Promise<AudioBuffer> {
  const sampleRate = Math.max(8000, Math.floor(options.sampleRate ?? 44100));
  const padding = Math.max(0.01, options.padding ?? 0.05);
  const params = normalizePlayParams(options);
  const estDur = estimateDuration(sound, {
    intensity: params.intensity,
    pitch: params.pitch,
  });
  // Account for max timing jitter (+8%) + padding
  const totalSeconds = estDur * 1.1 + padding;
  const frameCount = Math.max(1, Math.ceil(totalSeconds * sampleRate));

  const OfflineCtor: OfflineAudioContextConstructor | undefined =
    options.OfflineAudioContext ??
    (globalThis as unknown as { OfflineAudioContext?: OfflineAudioContextConstructor })
      .OfflineAudioContext;

  if (!OfflineCtor) {
    throw new Error(
      'satisfying-sfx: OfflineAudioContext is not available. Pass options.OfflineAudioContext in Node.js.',
    );
  }

  const offlineCtx = new OfflineCtor(1, frameCount, sampleRate);
  const engine = createSatisfyingSfx({
    context: offlineCtx,
    volume: options.masterVolume ?? 0.85,
  });

  engine.play(sound, {
    ...options,
    atTime: options.atTime ?? 0,
  });

  return offlineCtx.startRendering();
}
