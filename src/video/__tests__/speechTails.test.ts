import { afterAll, describe, expect, it } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveFfmpegPath } from '../../voice/voiceToolPaths';
import { extendPhraseEnds, levelsOfPcm, readSpeechLevels } from '../speechTails';

/** 10 ms levels: quiet everywhere, `loud` dB over the given [from, to) seconds. */
const levels = (totalS: number, spans: Array<[number, number, number]>): Float32Array => {
  const out = new Float32Array(Math.round(totalS * 100)).fill(-80);
  for (const [from, to, db] of spans) {
    for (let f = Math.round(from * 100); f < Math.round(to * 100); f++) out[f] = db;
  }
  return out;
};

describe('extendPhraseEnds', () => {
  it('moves an end the transcript cut short to where the voice stops', () => {
    const track = levels(5, [[0.5, 1.8, -12]]);
    expect(extendPhraseEnds([{ startS: 0.5, endS: 1.4 }], track)).toEqual([
      { startS: 0.5, endS: 1.8 },
    ]);
  });

  it('carries over a short breath but stops at a real pause', () => {
    // Voice to 1.5, a 0.1 s dip, voice to 1.9, then 0.3 s of quiet before more sound.
    const track = levels(5, [
      [0.5, 1.5, -12],
      [1.6, 1.9, -15],
      [2.2, 2.6, -14],
    ]);
    expect(extendPhraseEnds([{ startS: 0.5, endS: 1.2 }], track)[0]!.endS).toBe(1.9);
  });

  it('treats a level far below the phrase as quiet (bleed, room tone)', () => {
    const track = levels(5, [
      [0.5, 1.2, -10],
      [1.2, 3, -40],
    ]);
    expect(extendPhraseEnds([{ startS: 0.5, endS: 1.2 }], track)[0]!.endS).toBe(1.2);
  });

  it('never runs into the next phrase and never moves an end earlier', () => {
    const track = levels(5, [[0.5, 3, -12]]);
    const out = extendPhraseEnds(
      [
        { startS: 0.5, endS: 1.0, text: 'a' },
        { startS: 1.5, endS: 2.95, text: 'b' },
      ],
      track,
    );
    expect(out).toEqual([
      { startS: 0.5, endS: 1.48, text: 'a' },
      { startS: 1.5, endS: 3, text: 'b' },
    ]);
    expect(extendPhraseEnds([{ startS: 0.5, endS: 4.5 }], levels(5, [])).at(0)!.endS).toBe(4.5);
  });

  it('leaves the phrases alone without a speech track', () => {
    const phrases = [{ startS: 1, endS: 2 }];
    expect(extendPhraseEnds(phrases, new Float32Array())).toEqual(phrases);
  });
});

describe('speech levels', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'speech-tails-'));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('reads one level per 10 ms, loud where the track sounds', async () => {
    const wav = path.join(dir, 'speech.wav');
    // 0.5 s of tone, then 0.5 s of silence, stereo 48 kHz like the separated stem.
    execFileSync(resolveFfmpegPath(), [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=300:sample_rate=48000:duration=0.5,apad=pad_dur=0.5',
      '-ac',
      '2',
      wav,
    ]);
    const track = await readSpeechLevels(wav);
    expect(track.length).toBe(100);
    // ffmpeg's tone is at 1/8 scale: about -24 dBFS RMS.
    expect(track[20]!).toBeGreaterThan(-30);
    expect(track[80]!).toBeLessThan(-100);
  });

  it('measures full scale near 0 dB and silence far below', () => {
    const pcm = new Int16Array(320);
    pcm.fill(32767, 0, 160);
    const out = levelsOfPcm(pcm);
    expect(out.length).toBe(2);
    expect(out[0]!).toBeCloseTo(0, 1);
    expect(out[1]!).toBeLessThan(-100);
  });
});
