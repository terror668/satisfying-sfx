# satisfying-sfx

Zero-dependency Web Audio synthesizer for tactile, satisfying UI and game sound effects. No audio files, no external runtime dependencies, written in TypeScript.

**[Try the live interactive demo](https://terror668.github.io/satisfying-sfx/)** (mobile & iPhone friendly)

## Sounds

Six procedurally synthesized effects, each with organic per-trigger random variation:

| Sound | Character | Typical duration |
| --- | --- | --- |
| `pop` | Resonant low-mid body drop + upward suction snap + air burst | ~85–165 ms |
| `squish` | Dual counter-sweeping wet formants + subtle rubbery wobble | ~150–300 ms |
| `click` | Crisp high-passed switch impulse + damped housing ping + thock | ~32–68 ms |
| `peel` | Adhesive crackle sweep with micro-slip flutter + release snap | ~200–380 ms |
| `drip` | Upward water droplet chirp + tiny surface splash | ~85–160 ms |
| `bubble` | Elastic rising blip + glossy harmonic overtone + airy pop | ~68–135 ms |

## Usage

Because this package has zero runtime dependencies and compiles to standard ES modules, you can copy `dist/` or install directly from GitHub:

```bash
npm install github:terror668/satisfying-sfx
```

### Quick start

```ts
import { createSatisfyingSfx } from 'satisfying-sfx';

const sfx = createSatisfyingSfx({ volume: 0.85 });

// Automatically unlock Web Audio on the first touch/click (needed on iPhone / iOS Safari)
const detachUnlock = sfx.attachUnlockListeners();

// Play with organic random variation
sfx.pop();
sfx.squish({ intensity: 0.8, pitch: 0.9 });
sfx.click({ volume: 0.6, pitch: 1.2 });
sfx.peel({ intensity: 0.7 });
sfx.drip({ pitch: 1.1 });
sfx.bubble();

// Or play by name
sfx.play('pop', {
  volume: 0.8,    // 0..1 (default 0.8)
  pitch: 1.0,     // 0.25..4 (default 1.0)
  intensity: 0.6, // 0..1 (default 0.6)
  variation: 0.5, // 0..1 (default 0.5)
  seed: 42,       // optional integer seed for deterministic output
});

// Clean up when unmounting
detachUnlock();
await sfx.dispose();
```

### iPhone / iOS Safari unlock

iOS Safari suspends `AudioContext` until a user gesture occurs and often requires playing a silent buffer inside the first touch handler to wake up the audio hardware.

`satisfying-sfx` provides two ways to handle this:

```ts
// Option 1: Attach one-time capture-phase listeners (auto-detaches once unlocked)
const detach = sfx.attachUnlockListeners();

// Option 2: Unlock explicitly inside your own button or canvas handler
button.addEventListener('pointerdown', async () => {
  await sfx.unlock();
  sfx.pop();
});
```

### Offline rendering & deterministic seeds

Pass an `OfflineAudioContext` (browser or `node-web-audio-api` in Node.js) to render any sound offline. Supplying the same `seed` produces identical PCM output every time:

```ts
import { renderSoundOffline } from 'satisfying-sfx';

const buffer = await renderSoundOffline('bubble', {
  pitch: 1.1,
  intensity: 0.7,
  seed: 12345,
});

const samples = buffer.getChannelData(0);
```

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
npm run build:pages
```

Tests render all six sounds offline via `node-web-audio-api` and verify:
- No clipping (`peak < 1.0`) and no `NaN`/`Infinity` samples, even under full-intensity polyphony.
- Every sound is audible (`peak` and `rms` above threshold) and respects mute/volume.
- Active audio envelope starts promptly and decays within the expected duration.
- Identical seeds produce bit-for-bit identical waveforms; different seeds produce distinct variations.

## Credits & Disclosure

Built by the makers of [Pimple Game](https://pimplegame.com/).

This library was written with AI assistance and verified through automated offline Web Audio rendering tests.

## License

[MIT](./LICENSE)
