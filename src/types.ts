export const SOUND_NAMES = [
  'pop',
  'squish',
  'click',
  'peel',
  'drip',
  'bubble',
] as const;

export type SoundName = (typeof SOUND_NAMES)[number];

export interface PlayOptions {
  /** Output volume multiplier in [0, 1]. Default: 0.8 */
  volume?: number;
  /** Pitch multiplier in [0.25, 4]. Default: 1.0 */
  pitch?: number;
  /** Energy / weight of the sound in [0, 1]. Default: 0.6 */
  intensity?: number;
  /** Amount of random organic variation in [0, 1]. Default: 0.5 */
  variation?: number;
  /** Optional integer seed for deterministic, reproducible synthesis. */
  seed?: number;
  /** Optional AudioContext time (seconds) to schedule playback. Defaults to ctx.currentTime. */
  atTime?: number;
}

export interface PlayResult {
  /** Sound name that was synthesized. */
  sound: SoundName;
  /** Scheduled start time in AudioContext seconds. */
  startTime: number;
  /** Expected total duration of the synthesized sound in seconds. */
  duration: number;
  /** 32-bit unsigned seed used for this trigger. */
  seed: number;
}

export interface SfxEngineOptions {
  /** Optional pre-existing AudioContext or OfflineAudioContext. */
  context?: BaseAudioContext;
  /** Master output volume in [0, 1]. Default: 0.85 */
  volume?: number;
  /** Optional master seed for sequential triggers. */
  seed?: number;
  /** Maximum concurrent voices before stealing the oldest. Default: 12 */
  maxVoices?: number;
}

export interface OfflineAudioContextConstructor {
  new (numberOfChannels: number, length: number, sampleRate: number): OfflineAudioContext;
}

export interface OfflineRenderOptions extends PlayOptions {
  /** Sample rate in Hz. Default: 44100 */
  sampleRate?: number;
  /** Extra tail padding in seconds added after estimated duration. Default: 0.05 */
  padding?: number;
  /** Master volume in [0, 1]. Default: 0.85 */
  masterVolume?: number;
  /** Optional OfflineAudioContext constructor (useful in Node.js environments). */
  OfflineAudioContext?: OfflineAudioContextConstructor;
}

export interface SatisfyingSfx {
  play(sound: SoundName, options?: PlayOptions): PlayResult;
  pop(options?: PlayOptions): PlayResult;
  squish(options?: PlayOptions): PlayResult;
  click(options?: PlayOptions): PlayResult;
  peel(options?: PlayOptions): PlayResult;
  drip(options?: PlayOptions): PlayResult;
  bubble(options?: PlayOptions): PlayResult;
  /**
   * Unlocks Web Audio on iOS / iPhone Safari and other autoplay-restricted browsers.
   * Call inside a user gesture handler (touchstart, pointerdown, click, keydown).
   */
  unlock(): Promise<boolean>;
  /**
   * Attaches one-time gesture listeners to unlock Web Audio on first touch/click.
   * Returns a cleanup function to remove the listeners manually.
   */
  attachUnlockListeners(target?: EventTarget): () => void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  getContext(): BaseAudioContext | null;
  dispose(): Promise<void>;
}
