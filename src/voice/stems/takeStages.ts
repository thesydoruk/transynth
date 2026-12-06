/**
 * Every stage of a take, kept as FLAC so each can be listened to on its own,
 * and so a new placement or mix starts from the dry voice instead of Fish Speech.
 *
 *   fish.flac    what Fish Speech returned
 *   effect.flac  after the speaker's voice-fx chain (only when there is one)
 *   placed.flac  the voice on the original's timeline, at its mixed level
 *   final.flac   the mix the take was encoded from
 *   stages.json  how it was placed and mixed
 *
 * The original's own stages (clean voice, other speakers, bed, the designed
 * voice conversion) are not copied here: they belong to the original file.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { voiceTakeStagesDir } from '../../modStorage';
import { ensureDir } from '../../utils/file';
import type { Placement } from './placeTake';
import { encodeFlac } from './stemAudio';

export const TAKE_STAGES = ['fish', 'effect', 'placed', 'final'] as const;
export type TakeStage = (typeof TAKE_STAGES)[number];

export type TakeStagesMeta = {
  mixVersion: string;
  /** The separation the take was placed and mixed over. */
  stemsVersion: string;
  sourceSha1: string;
  plan: Placement[];
  gain: number;
};

export type TakeStagesInput = {
  fish: Buffer;
  /** Absent when the speaker has no effect: the stored effect stage is removed. */
  effect?: Buffer | null;
  placed: Buffer;
  final: Buffer;
};

export const takeStagesDir = voiceTakeStagesDir;

export const takeStageFile = (dir: string, stage: TakeStage): string =>
  path.join(dir, `${stage}.flac`);

const writeStage = async (dir: string, stage: TakeStage, wav: Buffer): Promise<void> => {
  const tag = crypto.randomBytes(4).toString('hex');
  const tmpWav = path.join(dir, `.${stage}.${tag}.wav`);
  const tmpFlac = path.join(dir, `.${stage}.${tag}.flac`);
  try {
    await fs.promises.writeFile(tmpWav, wav);
    await encodeFlac(tmpWav, tmpFlac);
    await fs.promises.rename(tmpFlac, takeStageFile(dir, stage));
  } finally {
    await fs.promises.rm(tmpWav, { force: true });
    await fs.promises.rm(tmpFlac, { force: true });
  }
};

export const saveTakeStages = async (
  dir: string,
  stages: TakeStagesInput,
  meta: TakeStagesMeta,
): Promise<void> => {
  ensureDir(dir);
  await writeStage(dir, 'fish', stages.fish);
  if (stages.effect) await writeStage(dir, 'effect', stages.effect);
  else await fs.promises.rm(takeStageFile(dir, 'effect'), { force: true });
  await writeStage(dir, 'placed', stages.placed);
  await writeStage(dir, 'final', stages.final);
  await fs.promises.writeFile(path.join(dir, 'stages.json'), JSON.stringify(meta, null, 2));
};

/** Only the mix changed: the dry stages stay, the placed voice and the mix are replaced. */
export const saveRemixedStages = async (
  dir: string,
  stages: Pick<TakeStagesInput, 'placed' | 'final'>,
  meta: TakeStagesMeta,
): Promise<void> => {
  await writeStage(dir, 'placed', stages.placed);
  await writeStage(dir, 'final', stages.final);
  await fs.promises.writeFile(path.join(dir, 'stages.json'), JSON.stringify(meta, null, 2));
};

/** The dry voice a remix starts from: after the effect when there is one. Null when none is kept. */
export const dryStageFile = (dir: string): string | null => {
  for (const stage of ['effect', 'fish'] as const) {
    const file = takeStageFile(dir, stage);
    if (fs.existsSync(file)) return file;
  }
  return null;
};

export const readTakeStagesMeta = (dir: string): TakeStagesMeta | null => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'stages.json'), 'utf8')) as TakeStagesMeta;
  } catch {
    return null;
  }
};

/** Stages that exist for a take, in pipeline order. */
export const listTakeStages = (dir: string): TakeStage[] =>
  TAKE_STAGES.filter((stage) => fs.existsSync(takeStageFile(dir, stage)));
