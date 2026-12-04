/**
 * Decode one original take and have it measured for vocal effort.
 *
 * The take is decoded here (the game's own container, then ffmpeg) and the WAV
 * goes to the voice-fx service, which measures it with Praat.
 */
import fs from 'node:fs';
import { ensureDir } from '../utils/file';
import { analyzeTake, type TakeAnalysis } from './designed/serviceClients';
import type { VoiceFileEntry } from './discoverVoiceFiles';
import { prepareReferenceAudio } from './prepareReferenceAudio';
import { effortFeaturesOf, type EffortFeatures, type TakeMeasures } from './vocalEffort/features';

/** What decoding needs of a take. */
export type TakeToMeasure = Pick<VoiceFileEntry, 'absolutePath' | 'ext' | 'lineKey' | 'variant'>;

export type TakeMeasurement = {
  /** Null when the take holds too little speech to measure. */
  features: EffortFeatures | null;
  /** Which set of measures the service answered with. */
  analyzer: string;
  /** Everything it measured, kept so a later rule needs no second decode. */
  measures: TakeMeasures | null;
};

/**
 * Throws when the take cannot be decoded or the service does not answer.
 * `workDir` is the take's own scratch folder and is removed.
 */
export const measureTakeEffort = async (
  take: TakeToMeasure,
  workDir: string,
  analyze: (wav: Buffer) => Promise<TakeAnalysis> = analyzeTake,
): Promise<TakeMeasurement> => {
  ensureDir(workDir);
  try {
    const wav = await fs.promises.readFile(await prepareReferenceAudio(take, workDir));
    const { analyzer, measures } = await analyze(wav);
    return { features: effortFeaturesOf(measures), analyzer, measures };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
};
