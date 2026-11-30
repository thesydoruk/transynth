import { afterAll, describe, expect, it } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveFfmpegPath } from '../../../voice/voiceToolPaths';
import { encodeSoundDub } from '../soundPack';
import { readWavFormat } from '../wavFormat';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sound-pack-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

/** One second of a stereo 48 kHz tone: the form the dub mix comes out in. */
const dubMix = (): string => {
  const file = path.join(dir, 'dub_uk.wav');
  execFileSync(resolveFfmpegPath(), [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000:duration=1',
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    file,
  ]);
  return file;
};

/** The WAV header as written (CI has ffmpeg but no ffprobe). */
const audioOf = (file: string) => readWavFormat(file);

const GAME_PCM = { formatTag: 1, channels: 1, sampleRate: 44100, bits: 16 };

describe('encodeSoundDub', () => {
  it('hands xWMAEncode a mono 44.1 kHz WAV and keeps what it writes at the sound path', async () => {
    const dub = dubMix();
    const out = path.join(dir, 'Sound/FX/OBJ/Television/OBJ_Television_Commercial_FatMan_01.xwm');
    let handed: ReturnType<typeof audioOf> | null = null;
    const bytes = await encodeSoundDub(dub, out, async (wav, xwm) => {
      handed = audioOf(wav);
      fs.writeFileSync(xwm, 'XWMA');
    });

    expect(handed).toEqual(GAME_PCM);
    expect(fs.readFileSync(out, 'utf8')).toBe('XWMA');
    expect(bytes).toBe(4);
    // The temporary WAV is gone.
    expect(
      fs.readdirSync(os.tmpdir()).some((f) => f.startsWith(`transynth-sound-${process.pid}-`)),
    ).toBe(false);
  });

  it('writes a .wav sound as PCM itself, without the encoder', async () => {
    const out = path.join(dir, 'Sound/FX/QST/Speech_01.wav');
    await encodeSoundDub(dubMix(), out, async () => {
      throw new Error('a WAV sound needs no xWMAEncode');
    });
    expect(audioOf(out)).toEqual(GAME_PCM);
  });

  it('refuses a format it cannot write', async () => {
    await expect(encodeSoundDub(dubMix(), path.join(dir, 'x.fuz'))).rejects.toThrow(/No encoder/);
  });
});
