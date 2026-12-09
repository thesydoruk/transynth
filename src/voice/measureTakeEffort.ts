/**
 * Have one original take measured for vocal effort.
 *
 * The take's clean voice (its separated FLAC stem) goes to the voice-fx service as it
 * is stored: the service decodes it and resamples it to its own analysis rate, so the
 * job spawns no ffmpeg per take. Compared on 589 takes of SS2 and Fallout 4 against the
 * earlier mono 22.05 kHz WAV: median pitch p99 0.12 st apart, brightness 0.016 dB.
 */
import fs from 'node:fs';
import { analyzeTake, type TakeAnalysis } from './designed/serviceClients';
import type { VoiceFileEntry } from './discoverVoiceFiles';
import { requireVoiceStems } from './stems/cleanVoice';
import { effortFeaturesOf, type EffortFeatures, type TakeMeasures } from './vocalEffort/features';

/** What measuring needs of a take. */
export type TakeToMeasure = Pick<VoiceFileEntry, 'absolutePath'>;

export type TakeMeasurement = {
  /** Null when the take holds too little speech to measure. */
  features: EffortFeatures | null;
  /** Which set of measures the service answered with. */
  analyzer: string;
  /** Everything it measured, kept so a later rule needs no second decode. */
  measures: TakeMeasures | null;
};

/** Throws when the take is not separated or the service does not answer. */
export const measureTakeEffort = async (
  take: TakeToMeasure,
  analyze: (audio: Buffer) => Promise<TakeAnalysis> = analyzeTake,
): Promise<TakeMeasurement> => {
  const stems = await requireVoiceStems(take.absolutePath);
  const { analyzer, measures } = await analyze(await fs.promises.readFile(stems.mainPath));
  return { features: effortFeaturesOf(measures), analyzer, measures };
};
