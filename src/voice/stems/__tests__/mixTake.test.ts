/**
 * The take mix with real ffmpeg: a line of two phrases with a shot between
 * them, and a dub of two pieces cut at its own pause.
 */
import { afterAll, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mixTakeOverStems } from '../mixTake';
import { floatWav, MIX_RATE } from '../stemAudio';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mix-take-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

type Burst = { from: number; to: number; amp: number; noise?: boolean };

const track = (name: string, totalS: number, bursts: Burst[]): string => {
  const samples = new Float32Array(Math.round(totalS * MIX_RATE));
  let seed = 7;
  for (const burst of bursts) {
    for (let i = Math.round(burst.from * MIX_RATE); i < Math.round(burst.to * MIX_RATE); i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      samples[i] = burst.noise
        ? burst.amp * ((seed / 0x7fffffff) * 2 - 1)
        : burst.amp * Math.sin((2 * Math.PI * 220 * i) / MIX_RATE);
    }
  }
  const file = path.join(root, `${name}.wav`);
  fs.writeFileSync(file, floatWav(samples));
  return file;
};

const samplesOf = (wav: Buffer): Float32Array => {
  const out = new Float32Array((wav.length - 44) / 4);
  for (let i = 0; i < out.length; i++) out[i] = wav.readFloatLE(44 + i * 4);
  return out;
};

const rms = (samples: Float32Array, fromS: number, toS: number): number => {
  let sum = 0;
  const from = Math.round(fromS * MIX_RATE);
  const to = Math.round(toS * MIX_RATE);
  for (let i = from; i < to; i++) sum += (samples[i] ?? 0) ** 2;
  return Math.sqrt(sum / (to - from));
};

describe('mixTakeOverStems', () => {
  it('lays each piece on its phrase, at the original level, over the shot between them', async () => {
    const main = track('main', 3, [
      { from: 0.4, to: 0.9, amp: 0.3 },
      { from: 2.0, to: 2.6, amp: 0.3 },
    ]);
    const bed = track('bed', 3, [{ from: 1.3, to: 1.5, amp: 0.5, noise: true }]);
    const dry = track('dry', 1.6, [
      { from: 0.1, to: 0.7, amp: 0.1 },
      { from: 1.0, to: 1.5, amp: 0.1 },
    ]);

    const mixed = await mixTakeOverStems(
      {
        mainPath: main,
        backgroundPath: bed,
        otherPaths: [],
        mainSpeaker: 'A',
        segments: [
          { start: 0.4, end: 0.9, speaker: 'A', text: 'No!' },
          { start: 2.0, end: 2.6, speaker: 'A', text: 'Get down!' },
        ],
      },
      dry,
    );

    expect(mixed.plan.map((p) => p.atS)).toEqual([0.37, 1.97]);
    expect(mixed.gain).toBeCloseTo(3, 1);

    const mix = samplesOf(mixed.mixWav);
    const voice = samplesOf(mixed.voiceWav);
    expect(mix.length / MIX_RATE).toBeCloseTo(3, 2);
    // The dub sits where the actor spoke, as loud as the actor was.
    expect(rms(voice, 0.45, 0.85)).toBeCloseTo(rms(mix, 0.45, 0.85), 3);
    expect(rms(voice, 0.45, 0.85) / (0.3 / Math.SQRT2)).toBeCloseTo(1, 1);
    expect(rms(voice, 2.05, 2.45)).toBeGreaterThan(0.15);
    // The shot stays between the phrases, and the lips never see it.
    expect(rms(mix, 1.32, 1.48)).toBeGreaterThan(0.2);
    expect(rms(voice, 1.32, 1.48)).toBeLessThan(0.001);
  }, 60_000);

  it('keeps every other speaker as recorded', async () => {
    const main = track('main2', 1, [{ from: 0.2, to: 0.6, amp: 0.2 }]);
    const baby = track('baby', 1, [{ from: 0.7, to: 0.9, amp: 0.25 }]);
    const dry = track('dry2', 0.5, [{ from: 0.05, to: 0.45, amp: 0.2 }]);

    const mixed = await mixTakeOverStems(
      { mainPath: main, backgroundPath: null, otherPaths: [baby], mainSpeaker: 'A', segments: [] },
      dry,
    );

    const mix = samplesOf(mixed.mixWav);
    expect(rms(mix, 0.72, 0.88) / (0.25 / Math.SQRT2)).toBeCloseTo(1, 1);
    expect(rms(samplesOf(mixed.voiceWav), 0.72, 0.88)).toBeLessThan(0.001);
  }, 60_000);
});
