/**
 * The clean voice of an original take: the line's own speaker, separated from
 * the sound effects, the music and every other voice in the file.
 *
 * Everything that listens to an original — the reference Fish Speech clones,
 * the conversion into a designed voice, the effect fit, the effort analysis —
 * gets this track and never the file as it is. There is no fallback: a take
 * whose file is not separated yet cannot be used, and says so.
 */
import fs from 'node:fs';
import { sha1HexFile } from '../../utils/hash';
import { decodeAudioToReferenceWav } from '../ffmpegAudio';
import { readVoiceStemsAsync, type VoiceStems } from './manifest';

export class VoiceNotSeparatedError extends Error {
  constructor(readonly absPath: string) {
    super(`the original take is not separated yet: ${absPath}`);
    this.name = 'VoiceNotSeparatedError';
  }
}

export const isVoiceNotSeparatedError = (err: unknown): err is VoiceNotSeparatedError =>
  err instanceof VoiceNotSeparatedError;

/** SHA-1 per file, trusted while its size and mtime hold: one job reads one take many times. */
const sha1Cache = new Map<string, { stamp: string; sha1: string }>();
const SHA1_CACHE_MAX = 50_000;

export const sourceSha1Of = async (absPath: string): Promise<string> => {
  const stat = await fs.promises.stat(absPath);
  const stamp = `${stat.size}|${stat.mtimeMs}`;
  const cached = sha1Cache.get(absPath);
  if (cached?.stamp === stamp) return cached.sha1;
  const sha1 = (await sha1HexFile(absPath)).toLowerCase();
  if (sha1Cache.size >= SHA1_CACHE_MAX) sha1Cache.clear();
  sha1Cache.set(absPath, { stamp, sha1 });
  return sha1;
};

/** The separation of an original take; throws when it has none. */
export const requireVoiceStems = async (absPath: string): Promise<VoiceStems> => {
  const stems = await readVoiceStemsAsync(await sourceSha1Of(absPath));
  if (!stems) throw new VoiceNotSeparatedError(absPath);
  return stems;
};

/** The take's clean voice as a reference WAV (`decodeAudioToReferenceWav`'s format). */
export const decodeCleanVoiceToReferenceWav = async (
  absPath: string,
  outputPath: string,
): Promise<void> => {
  const stems = await requireVoiceStems(absPath);
  await decodeAudioToReferenceWav(stems.mainPath, outputPath);
};
