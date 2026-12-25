interface GlobalWithWebkitAudio {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

/**
 * Resolves the browser's AudioContext constructor, supporting legacy webkitAudioContext
 * for older iOS Safari versions.
 */
export function resolveAudioContextConstructor(): (typeof AudioContext) | null {
  const g = globalThis as unknown as GlobalWithWebkitAudio;
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

/**
 * Unlocks an AudioContext on iOS / iPhone Safari and other mobile browsers.
 * Resumes the context if suspended/interrupted and plays a 1-sample silent buffer
 * to satisfy iOS Safari's strict user-gesture audio unlock requirement.
 */
export async function unlockAudioContext(ctx: AudioContext): Promise<boolean> {
  if (ctx.state === 'closed') {
    return false;
  }

  try {
    // Playing a 1-sample silent buffer inside a touch/click handler reliably
    // wakes up the iOS Safari audio hardware even when state appears running.
    const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
    const src = ctx.createBufferSource();
    src.buffer = silent;
    src.connect(ctx.destination);
    src.start(0);
    src.stop(ctx.currentTime + 0.001);
  } catch {
    // Ignore if node creation fails in restricted states
  }

  const state = ctx.state as string;
  if (state === 'suspended' || state === 'interrupted') {
    try {
      await ctx.resume();
    } catch {
      return false;
    }
  }

  return ctx.state === 'running';
}

const UNLOCK_EVENTS = ['touchstart', 'touchend', 'pointerdown', 'mousedown', 'keydown'] as const;

/**
 * Attaches capture-phase user-gesture listeners that invoke `onUnlock` on the first
 * interaction (essential for iPhone / iOS Safari) and automatically clean up once unlocked.
 */
export function attachFirstGestureUnlock(
  onUnlock: () => Promise<boolean>,
  target?: EventTarget,
): () => void {
  const eventTarget =
    target ?? (typeof window !== 'undefined' ? window : undefined);

  if (!eventTarget || typeof eventTarget.addEventListener !== 'function') {
    return () => {};
  }

  let active = true;
  let inFlight = false;

  const cleanup = () => {
    if (!active) return;
    active = false;
    for (const evt of UNLOCK_EVENTS) {
      eventTarget.removeEventListener(evt, handler, true);
    }
  };

  const handler = () => {
    if (!active || inFlight) return;
    inFlight = true;
    void onUnlock()
      .then((unlocked) => {
        if (unlocked) {
          cleanup();
        }
      })
      .finally(() => {
        inFlight = false;
      });
  };

  for (const evt of UNLOCK_EVENTS) {
    eventTarget.addEventListener(evt, handler, { capture: true, passive: true });
  }

  return cleanup;
}
