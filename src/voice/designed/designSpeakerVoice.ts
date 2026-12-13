/**
 * Make a voice for one speaker and give it to them.
 *
 * The speaker's original takes are measured first (speaker embedding, pitch),
 * so the new voice can be shown to differ from the actor. Only separated takes
 * count (their clean voice is what is measured); a speaker with none of them
 * is skipped, not failed, and gets a voice once more of the mod is separated. Then the voice-design
 * service makes several samples from the description — every sample is another
 * voice — and the pick rules (`pickDesign`) choose one. When none passes, more
 * samples are made; the bar is not lowered.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Tx } from '../../db';
import { gamePlugin } from '../../games/registry';
import { loadModImportPaths } from '../../import/mod/resolvePaths';
import { loadImportedMod } from '../../modImport';
import { log } from '../../logger';
import { isDependencyUnavailableError } from '../../pipeline/errors';
import { mapWithConcurrency } from '../../utils/concurrency';
import { prepareReferenceAudio } from '../prepareReferenceAudio';
import { findSeparatedSources } from '../stems/separatedSources';
import { resolveVoiceSourceFileHashes, voiceSourceHashMapKey } from '../voiceSourceFileHashes';
import {
  assignVoiceDesign,
  createVoiceDesign,
  designSpeakerKey,
  findAssignedVoiceDesigns,
  type VoiceDesign,
} from './designStore';
import {
  actorSimilarityLimit,
  DESIGN_PICK_RULES,
  mergeVoiceProfiles,
  describesChild,
  judgeDesignSamples,
  pickDesign,
  summarizeDesignVerdicts,
  type DesignCandidate,
  type DesignPickRules,
  type VoiceProfile,
  type VoiceSex,
} from './pickDesign';
import {
  designVoice,
  measureVoice,
  type DesignedVoiceSample,
  type VoiceMeasurement,
} from './serviceClients';

/**
 * What every sample says: about twenty seconds of plain speech, long enough to
 * measure a voice and to convert into it. It is stored with the voice, as the
 * transcript of its sample.
 */
export const DESIGN_SAMPLE_TEXT =
  'I have walked this road more times than I can count, and it never looks the same twice. ' +
  'Some mornings the fog sits so low you can barely see your own hands. ' +
  'Other days the sun comes up clear and bright, and you can see all the way to the hills. ' +
  'Either way, you keep moving, because standing still never got anyone home.';

/** Original takes measured to learn the actor's voice. */
const ACTOR_CLIPS = 8;
/** Originals whose size is being read at once. */
const STAT_CONCURRENCY = 16;
/**
 * Fewer separated takes than this and the speaker is skipped. The actor is only
 * compared against, so one take is enough; a speaker with none has no spoken line
 * to dub either.
 */
export const MIN_SEPARATED_TAKES = 1;
const SAMPLES_PER_ROUND = 8;
const MAX_ROUNDS = 3;
/** Above this median pitch (semitones over 55 Hz) an unlabelled speaker is taken for a woman. */
const SEX_PITCH_BOUNDARY_ST = 19.5;

export type DesignSpeakerVoiceOptions = {
  modId: number;
  tgtLang: string;
  speakerKey: string;
  /** Description of the voice, in English. */
  instruct: string;
  /** Left out, it is read off the actor's pitch. */
  sex?: VoiceSex | null;
  label?: string;
  rules?: DesignPickRules;
  shouldCancel?: () => boolean;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
};

export type DesignSpeakerVoiceResult = {
  design: VoiceDesign;
  speakerKey: string;
  sex: VoiceSex | null;
  actorPitchSt: number | null;
  actorSimilarity: number;
  /** Largest similarity to a voice another speaker has. */
  nearestTaken: number | null;
  /** Samples made before one passed. */
  samples: number;
};

/** The speaker has too few separated takes to measure the actor: nothing was made. */
export type DesignSpeakerVoiceSkip = {
  skipped: 'not-separated';
  speakerKey: string;
  separatedTakes: number;
  needed: number;
};

class SpeakerNotSeparatedError extends Error {
  constructor(readonly separatedTakes: number) {
    super(`only ${separatedTakes} separated takes`);
  }
}

type Sample = DesignCandidate<{ sample: DesignedVoiceSample; measured: VoiceMeasurement }>;

/** The actor's voice, from the speaker's largest takes in this mod. */
const measureActor = async (
  db: Tx,
  options: DesignSpeakerVoiceOptions,
  workDir: string,
): Promise<{ game: string; profile: VoiceProfile }> => {
  const mod = await loadImportedMod(db, options.modId);
  const voice = gamePlugin(mod.game).voice;
  if (!voice?.designedVoices) throw new Error('This game has no designed voices');
  const paths = await loadModImportPaths(db, { modId: options.modId });
  const takes = await voice.listTakes(db, {
    modId: options.modId,
    extractDir: paths.extractDir,
    pluginPath: paths.pluginPath,
    srcLang: mod.srcLang,
    targetLang: options.tgtLang.trim().toLowerCase(),
    speakerKey: options.speakerKey,
  });
  if (takes.length === 0) throw new Error(`Speaker ${options.speakerKey} has no takes in this mod`);
  const hashes = await resolveVoiceSourceFileHashes(
    db,
    takes.map((take) => ({
      modId: options.modId,
      relPath: take.entry.relPath,
      absPath: take.entry.absolutePath,
    })),
    { trustStored: true },
  );
  const sha1Of = (take: (typeof takes)[number]): string | undefined =>
    hashes.get(voiceSourceHashMapKey(options.modId, take.entry.relPath))?.toLowerCase();
  // A speaker can have thousands of takes: ask the store once, not a manifest per take.
  const { separated } = await findSeparatedSources(
    db,
    takes.flatMap((take) => sha1Of(take) ?? []),
  );
  // The largest separated files are the longest takes: the most voice per measurement.
  const sized = (
    await mapWithConcurrency(
      takes.filter((take) => separated.has(sha1Of(take) ?? '')),
      STAT_CONCURRENCY,
      async (take) => ({
        entry: take.entry,
        size: (await fs.promises.stat(take.entry.absolutePath)).size,
      }),
    )
  )
    .sort((a, b) => b.size - a.size)
    .slice(0, ACTOR_CLIPS);
  if (sized.length < MIN_SEPARATED_TAKES) throw new SpeakerNotSeparatedError(sized.length);

  const measured = await mapWithConcurrency(sized, ACTOR_CLIPS, async ({ entry }, index) => {
    try {
      const dir = path.join(workDir, `actor-${index}`);
      await fs.promises.mkdir(dir, { recursive: true });
      const wav = await prepareReferenceAudio(entry, dir);
      return await measureVoice(await fs.promises.readFile(wav), options.signal);
    } catch (err) {
      if (isDependencyUnavailableError(err) || options.signal?.aborted) throw err;
      // A take too short to measure, or one that does not decode: the others stand.
      return null;
    }
  });
  const profile = mergeVoiceProfiles(
    measured
      .filter((m): m is VoiceMeasurement => m != null)
      .map((m) => ({ embedding: m.embedding, pitchSt: m.pitchSt })),
  );
  if (!profile) throw new Error(`None of ${options.speakerKey}'s takes could be measured`);
  return { game: mod.game, profile };
};

const makeSamples = async (
  options: DesignSpeakerVoiceOptions,
  count: number,
): Promise<Sample[]> => {
  const made = await mapWithConcurrency(
    Array.from({ length: count }),
    count,
    async (): Promise<Sample | null> => {
      const sample = await designVoice({
        instruct: options.instruct,
        text: DESIGN_SAMPLE_TEXT,
        language: 'English',
        signal: options.signal,
      });
      const measured = await measureVoice(sample.audio, options.signal);
      return {
        value: { sample, measured },
        embedding: measured.embedding,
        pitchSt: measured.pitchSt,
      };
    },
  );
  return made.filter((sample): sample is Sample => sample != null);
};

export const designSpeakerVoice = async (
  db: Tx,
  options: DesignSpeakerVoiceOptions,
): Promise<DesignSpeakerVoiceResult | DesignSpeakerVoiceSkip> => {
  const instruct = options.instruct.trim();
  if (!instruct) throw new Error('A voice needs a description');
  const speakerKey = designSpeakerKey(options.speakerKey);
  const rules = options.rules ?? DESIGN_PICK_RULES;
  const total = 1 + MAX_ROUNDS;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-design-'));
  try {
    options.onProgress?.(0, total);
    let actor: Awaited<ReturnType<typeof measureActor>>;
    try {
      actor = await measureActor(db, options, workDir);
    } catch (err) {
      if (!(err instanceof SpeakerNotSeparatedError)) throw err;
      options.onProgress?.(total, total);
      return {
        skipped: 'not-separated',
        speakerKey,
        separatedTakes: err.separatedTakes,
        needed: MIN_SEPARATED_TAKES,
      };
    }
    const sex =
      options.sex ??
      (actor.profile.pitchSt == null
        ? null
        : actor.profile.pitchSt > SEX_PITCH_BOUNDARY_ST
          ? 'female'
          : 'male');
    const child = describesChild(instruct);
    const taken = [...(await findAssignedVoiceDesigns(db, actor.game)).values()]
      .filter((other) => other.speakerKey !== speakerKey && other.design.embedding)
      .map((other) => ({ embedding: other.design.embedding!, pitchSt: other.design.pitchSt }));

    const samples: Sample[] = [];
    let verdicts = '';
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
      if (options.shouldCancel?.()) throw new Error('Cancelled');
      options.onProgress?.(round, total);
      samples.push(...(await makeSamples(options, SAMPLES_PER_ROUND)));
      const pick = pickDesign(samples, actor.profile, { sex, child, taken, rules });
      if (!pick) {
        const judged = judgeDesignSamples(samples, actor.profile, { sex, child, rules });
        verdicts = summarizeDesignVerdicts(judged.samples, actor.profile, judged.window);
        log.warn(`[Voice design] ${options.speakerKey}: no sample passed after round ${round}`, {
          modId: options.modId,
          sex,
          child,
          summary: verdicts,
          samples: judged.samples.map(
            (v) =>
              `${v.actorSimilarity.toFixed(3)}/${v.pitchSt == null ? '-' : v.pitchSt.toFixed(1)}` +
              `${v.rejected ? ` ${v.rejected}` : ''}`,
          ),
        });
        continue;
      }

      const { sample, measured } = pick.value;
      const design = await createVoiceDesign(db, {
        game: actor.game,
        origin: 'designed',
        audio: sample.audio,
        durationSec: measured.durationSec || sample.durationSec,
        label: options.label?.trim() || options.speakerKey,
        instruct,
        refText: DESIGN_SAMPLE_TEXT,
        pitchSt: measured.pitchSt,
        embedding: measured.embedding,
        embeddingModel: measured.embeddingModel,
      });
      await assignVoiceDesign(db, {
        game: actor.game,
        speakerKey,
        designId: design.id,
        actorSimilarity: pick.actorSimilarity,
        actorPitchSt: actor.profile.pitchSt,
      });
      options.onProgress?.(total, total);
      return {
        design,
        speakerKey,
        sex,
        actorPitchSt: actor.profile.pitchSt,
        actorSimilarity: pick.actorSimilarity,
        nearestTaken: pick.nearestTaken,
        samples: samples.length,
      };
    }
    throw new Error(
      `None of ${samples.length} samples is far enough from the actor ` +
        `(similarity at most ${actorSimilarityLimit(rules, child)}, pitch at least ${rules.minPitchGapSt} st away` +
        `${child ? ', in the child range' : sex ? `, in the ${sex} range` : ''}); try another description` +
        (verdicts ? ` (${verdicts})` : ''),
    );
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
};
