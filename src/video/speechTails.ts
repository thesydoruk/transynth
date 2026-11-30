/**
 * Where a phrase's voice really stops.
 *
 * audio-intel ends a segment before the last word fades: on the twelve Fallout 4
 * videos 196 of 231 phrases ended 0.15 s or more before the speech track went
 * quiet (median 0.2–0.4 s per video, up to 1 s). The dub clones each take from
 * its phrase's own slice and fits the take to it, so a clipped slice gives a
 * clipped take. The speech track holds the separated voice alone, so its level
 * says where the voice ends: the last 10 ms frame within 25 dB of the phrase's
 * own peak (and above -60 dBFS) before a 150 ms pause, never past the start of
 * the next phrase.
 * Ends only move later; starts are left as the transcript has them.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveFfmpegPath } from '../voice/voiceToolPaths';

const execFileAsync = promisify(execFile);

/** dBFS of every 10 ms frame of a track. */
export type SpeechLevels = Float32Array;

export const FRAME_S = 0.01;
/** A frame this far below the phrase's peak counts as quiet. */
export const TAIL_DROP_DB = 25;
/** Below this a frame is quiet however soft the phrase itself is (dBFS). */
export const QUIET_DBFS = -60;
/** Quiet this long ends the voice. */
export const TAIL_PAUSE_S = 0.15;
/** How close an extended end may come to the next phrase. */
export const NEXT_GAP_S = 0.02;

const SAMPLE_RATE = 16000;
const FRAME = SAMPLE_RATE * FRAME_S;

/** 16-bit mono PCM → dBFS per frame. */
export const levelsOfPcm = (pcm: Int16Array): SpeechLevels => {
  const out = new Float32Array(Math.floor(pcm.length / FRAME));
  for (let f = 0; f < out.length; f++) {
    let sum = 0;
    for (let i = f * FRAME; i < (f + 1) * FRAME; i++) sum += pcm[i]! * pcm[i]!;
    out[f] = 10 * Math.log10(sum / FRAME / 32768 / 32768 + 1e-12);
  }
  return out;
};

/** The speech track's levels, decoded by ffmpeg. */
export const readSpeechLevels = async (wavPath: string): Promise<SpeechLevels> => {
  const { stdout } = await execFileAsync(
    resolveFfmpegPath(),
    ['-v', 'error', '-i', wavPath, '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', '-'],
    { encoding: 'buffer', maxBuffer: 1 << 30 },
  );
  const bytes = Buffer.from(stdout);
  return levelsOfPcm(new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 2)));
};

type Timed = { startS: number; endS: number };

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** The phrases (in time order) with every end moved to where the voice goes quiet. */
export const extendPhraseEnds = <T extends Timed>(
  phrases: readonly T[],
  levels: SpeechLevels,
): T[] => {
  if (levels.length === 0) return [...phrases];
  const frame = (s: number): number =>
    Math.min(levels.length - 1, Math.max(0, Math.round(s / FRAME_S)));
  const totalS = levels.length * FRAME_S;
  return phrases.map((phrase, i) => {
    let peak = -Infinity;
    for (let f = frame(phrase.startS); f <= frame(phrase.endS); f++) {
      peak = Math.max(peak, levels[f]!);
    }
    const floor = Math.max(peak - TAIL_DROP_DB, QUIET_DBFS);
    const limit = (phrases[i + 1]?.startS ?? totalS) - NEXT_GAP_S;
    const from = frame(phrase.endS);
    let last = from;
    let quiet = 0;
    for (let f = from + 1; (f + 1) * FRAME_S <= limit; f++) {
      if (levels[f]! > floor) {
        last = f;
        quiet = 0;
      } else if ((quiet += FRAME_S) > TAIL_PAUSE_S) {
        break;
      }
    }
    if (last === from) return phrase;
    // The end of the last loud frame.
    const endS = round3(Math.min(limit, (last + 1) * FRAME_S));
    return endS > phrase.endS ? { ...phrase, endS } : phrase;
  });
};
