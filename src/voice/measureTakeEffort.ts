/**
 * Decode one original take and measure its vocal effort.
 *
 * Kept apart from the analysis so a worker thread can load it without the
 * database: `effortMeasurePool` runs this on its threads, and on the calling
 * thread where threads cannot start.
 */
import fs from 'node:fs';
import { ensureDir } from '../utils/file';
import type { VoiceFileEntry } from './discoverVoiceFiles';
import { prepareReferenceAudio } from './prepareReferenceAudio';
import { readPcmFromWav } from './speakerReference/pcm';
import { extractEffortFeatures, type EffortFeatures } from './vocalEffort/features';

/** What decoding needs of a take; plain data, so it can be posted to a thread. */
export type TakeToMeasure = Pick<VoiceFileEntry, 'absolutePath' | 'ext' | 'lineKey' | 'variant'>;

/**
 * Null when the take holds too little speech to measure; throws when it cannot
 * be decoded. `workDir` is the take's own scratch folder and is removed.
 */
export const measureTakeEffort = async (
  take: TakeToMeasure,
  workDir: string,
): Promise<EffortFeatures | null> => {
  ensureDir(workDir);
  try {
    const { samples, sampleRate } = readPcmFromWav(await prepareReferenceAudio(take, workDir));
    return extractEffortFeatures(samples, sampleRate);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
};
