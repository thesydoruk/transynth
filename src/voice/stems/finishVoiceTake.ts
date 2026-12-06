/**
 * From the dry voice to the take on disk: place it, mix it over the original's
 * bed and other speakers, lip-sync the voice alone, encode.
 *
 * Both synthesis paths (the mod-wide job and the single line) end here, and so
 * does a remix: a take whose stages were mixed with an older
 * `VOICE_MIX_VERSION` is mixed again from its stored dry voice, without Fish
 * Speech.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { GameId } from '../../types';
import type { VoiceFileEntry } from '../discoverVoiceFiles';
import type { FaceFxActorSex } from '../faceFx/generateFfxanim';
import type { BuiltVoiceTake, VoiceTakeFormat } from '../takeFormat';
import { writeVoiceTake } from '../takeSidecars';
import { requireVoiceStems } from './cleanVoice';
import { mixTakeOverStems, VOICE_MIX_VERSION } from './mixTake';
import {
  dryStageFile,
  readTakeStagesMeta,
  saveRemixedStages,
  saveTakeStages,
  takeStagesDir,
  type TakeStagesInput,
  type TakeStagesMeta,
} from './takeStages';

export type FinishVoiceTakeInput = {
  takes: VoiceTakeFormat;
  game: GameId;
  /** Scratch directory the caller owns and removes. */
  workDir: string;
  entry: Pick<VoiceFileEntry, 'absolutePath' | 'fileName'>;
  /** The spoken text, for lip-sync. */
  text: string;
  actor?: FaceFxActorSex;
  includePreviewWav?: boolean;
};

export type FinishedVoiceTake = {
  built: BuiltVoiceTake;
  stages: TakeStagesInput;
  meta: TakeStagesMeta;
};

const buildFromDry = async (
  input: FinishVoiceTakeInput,
  dryPath: string,
): Promise<{ built: BuiltVoiceTake; placed: Buffer; final: Buffer; meta: TakeStagesMeta }> => {
  const stems = await requireVoiceStems(input.entry.absolutePath);
  const mixed = await mixTakeOverStems(stems, dryPath);
  const built = await input.takes.build({
    game: input.game,
    ttsWav: mixed.mixWav,
    lipWav: mixed.voiceWav,
    workDir: input.workDir,
    fileName: input.entry.fileName,
    text: input.text,
    sourceTakePath: input.entry.absolutePath,
    actor: input.actor,
    includePreviewWav: input.includePreviewWav,
  });
  return {
    built,
    placed: mixed.voiceWav,
    final: mixed.mixWav,
    meta: {
      mixVersion: mixed.version,
      stemsVersion: stems.version,
      sourceSha1: stems.sourceSha1,
      plan: mixed.plan,
      gain: mixed.gain,
    },
  };
};

/** Fish Speech's WAV and, when the speaker has one, the WAV after the effect. */
export const finishVoiceTake = async (
  input: FinishVoiceTakeInput & { fishWav: Buffer; effectWav: Buffer | null },
): Promise<FinishedVoiceTake> => {
  const dryPath = path.join(input.workDir, 'dry.wav');
  await fs.promises.writeFile(dryPath, input.effectWav ?? input.fishWav);
  const done = await buildFromDry(input, dryPath);
  return {
    built: done.built,
    stages: {
      fish: input.fishWav,
      effect: input.effectWav,
      placed: done.placed,
      final: done.final,
    },
    meta: done.meta,
  };
};

/** Keep the stages of a take just written. */
export const saveFinishedStages = (
  modId: number,
  tgtLang: string,
  takeRel: string,
  finished: FinishedVoiceTake,
): Promise<void> =>
  saveTakeStages(takeStagesDir(modId, tgtLang, takeRel), finished.stages, finished.meta);

/** Has the take been mixed with an older placement or mix, and is its dry voice kept? */
export const takeNeedsRemix = (modId: number, tgtLang: string, takeRel: string): boolean => {
  const dir = takeStagesDir(modId, tgtLang, takeRel);
  const meta = readTakeStagesMeta(dir);
  return !!meta && meta.mixVersion !== VOICE_MIX_VERSION && dryStageFile(dir) !== null;
};

/** Mix a take again from its stored dry voice and write it. False when there is nothing to start from. */
export const remixVoiceTake = async (
  input: FinishVoiceTakeInput & {
    modId: number;
    tgtLang: string;
    takeRel: string;
    takeDest: string;
  },
): Promise<boolean> => {
  const dir = takeStagesDir(input.modId, input.tgtLang, input.takeRel);
  const dry = dryStageFile(dir);
  if (!dry) return false;
  const done = await buildFromDry(input, dry);
  writeVoiceTake(input.takeDest, done.built);
  await saveRemixedStages(dir, { placed: done.placed, final: done.final }, done.meta);
  return true;
};
