/**
 * A sound asset's dub in the sound's own format.
 *
 * The mix is 48 kHz stereo (the form the Bink videos take); the game's sound
 * effects are mono 44.1 kHz. A `.xwm` sound is encoded by xWMAEncode in
 * bethesda-tools — the same call, bitrate and `tools` pool the voice takes use —
 * a `.wav` one is written as PCM.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileAsync } from '../../utils/execFile';
import { ensureDir } from '../../utils/file';
import { resolveFfmpegPath } from '../../voice/voiceToolPaths';
import { encodeWavToXwm } from '../../voice/xwmEncode';

export type EncodeXwm = (wavPath: string, xwmPath: string) => Promise<void>;

const toGamePcm = (input: string, output: string) =>
  execFileAsync(resolveFfmpegPath(), [
    '-y',
    '-v',
    'error',
    '-i',
    input,
    '-ac',
    '1',
    '-ar',
    '44100',
    '-c:a',
    'pcm_s16le',
    output,
  ]);

/** Write `dubWav` as the game's sound at `outPath` (its extension picks the format); returns the bytes. */
export const encodeSoundDub = async (
  dubWav: string,
  outPath: string,
  encodeXwm: EncodeXwm = encodeWavToXwm,
): Promise<number> => {
  ensureDir(path.dirname(outPath));
  const ext = path.extname(outPath).toLowerCase();
  if (ext === '.wav') {
    await toGamePcm(dubWav, outPath);
  } else if (ext === '.xwm') {
    const pcm = path.join(os.tmpdir(), `transynth-sound-${process.pid}-${Date.now()}.wav`);
    try {
      await toGamePcm(dubWav, pcm);
      await encodeXwm(pcm, outPath);
    } finally {
      fs.rmSync(pcm, { force: true });
    }
  } else {
    throw new Error(`No encoder for a ${ext || 'extensionless'} sound: ${outPath}`);
  }
  return fs.statSync(outPath).size;
};
