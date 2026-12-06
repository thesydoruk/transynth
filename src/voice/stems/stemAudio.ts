/**
 * Samples in and out of ffmpeg for the take mix: mono float at one rate.
 *
 * The mix runs at the rate audio-intel returns its tracks in, so the stems are
 * read as they are and only the synthesized voice is resampled on the way in.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { execFileAsync } from '../../utils/execFile';
import { resolveFfmpegPath } from '../voiceToolPaths';

const execFileBuffer = promisify(execFile);

/** audio-intel's track rate; the mix and the stage files use it. */
export const MIX_RATE = 48000;
/** Level frames, as in the video tracks (`video/speechTails`). */
export const FRAME_S = 0.01;

export const decodeMono = async (file: string, rate = MIX_RATE): Promise<Float32Array> => {
  const { stdout } = await execFileBuffer(
    resolveFfmpegPath(),
    ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'],
    { encoding: 'buffer', maxBuffer: 1 << 30 },
  );
  const bytes = Buffer.from(stdout);
  const out = new Float32Array(Math.floor(bytes.length / 4));
  for (let i = 0; i < out.length; i++) out[i] = bytes.readFloatLE(i * 4);
  return out;
};

/** A mono 32-bit float WAV. */
export const floatWav = (samples: Float32Array, rate = MIX_RATE): Buffer => {
  const data = samples.length * 4;
  const out = Buffer.alloc(44 + data);
  out.write('RIFF', 0, 'ascii');
  out.writeUInt32LE(36 + data, 4);
  out.write('WAVE', 8, 'ascii');
  out.write('fmt ', 12, 'ascii');
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(3, 20); // IEEE float
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 4, 28);
  out.writeUInt16LE(4, 32);
  out.writeUInt16LE(32, 34);
  out.write('data', 36, 'ascii');
  out.writeUInt32LE(data, 40);
  for (let i = 0; i < samples.length; i++) out.writeFloatLE(samples[i]!, 44 + i * 4);
  return out;
};

/** Any audio file → FLAC, lossless, at the input's own rate and depth. */
export const encodeFlac = async (input: string, output: string): Promise<void> => {
  await execFileAsync(resolveFfmpegPath(), [
    '-v',
    'error',
    '-y',
    '-i',
    input,
    '-c:a',
    'flac',
    '-compression_level',
    '8',
    output,
  ]);
};

/** dBFS of every frame. */
export const frameLevels = (samples: Float32Array, rate = MIX_RATE): Float32Array => {
  const size = Math.max(1, Math.round(rate * FRAME_S));
  const out = new Float32Array(Math.floor(samples.length / size));
  for (let f = 0; f < out.length; f++) {
    let sum = 0;
    for (let i = f * size; i < (f + 1) * size; i++) sum += samples[i]! * samples[i]!;
    const rms = Math.sqrt(sum / size);
    out[f] = rms > 0 ? 20 * Math.log10(rms) : -120;
  }
  return out;
};

/** RMS over the frames within `dropDb` of the loudest one: the level of the voice, not of its pauses. */
export const activeRms = (samples: Float32Array, rate = MIX_RATE, dropDb = 30): number => {
  const levels = frameLevels(samples, rate);
  if (levels.length === 0) return 0;
  let peak = -Infinity;
  for (const level of levels) peak = Math.max(peak, level);
  const size = Math.max(1, Math.round(rate * FRAME_S));
  let sum = 0;
  let count = 0;
  for (let f = 0; f < levels.length; f++) {
    if (levels[f]! < peak - dropDb) continue;
    for (let i = f * size; i < (f + 1) * size; i++) sum += samples[i]! * samples[i]!;
    count += size;
  }
  return count > 0 ? Math.sqrt(sum / count) : 0;
};

export const writeFloatWavFile = (file: string, samples: Float32Array, rate = MIX_RATE): void =>
  fs.writeFileSync(file, floatWav(samples, rate));
