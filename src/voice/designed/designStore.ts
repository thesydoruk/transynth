/**
 * Designed voices: voices nobody owns, one per speaker of a game.
 *
 * A design is a short FLAC sample (made by the voice-design service from a
 * description, or uploaded) with its measurements. An assignment gives a
 * speaker key of a game one design; the game is the reference game key, so
 * every mod of a game shares the voices, and they outlive any one mod.
 *
 * Rows live in `voice_designs` and `voice_design_assignments`, the samples
 * under `_designed_voice/` in mod storage (`voiceDesignAudioPath`).
 */
import fs from 'node:fs';
import type { Tx } from '../../db';
import { referenceGameKey } from '../../games/referenceKey';
import { convertedClipsDir, voiceDesignAudioPath } from '../../modStorage';
import { sha1Hex } from '../../utils/hash';
import { writeBufferAtomic } from './atomicWrite';
import { isSpeakerEffect, type SpeakerEffect, type VoiceEffectStep } from './voiceEffect';

export type VoiceDesignOrigin = 'designed' | 'uploaded';

export type VoiceDesign = {
  id: number;
  /** Reference game key. */
  game: string;
  origin: VoiceDesignOrigin;
  label: string;
  /** The description the voice was made from; null for an uploaded one. */
  instruct: string | null;
  /** What the sample says, when known. */
  refText: string | null;
  audioSha1: string;
  fileSize: number;
  durationSec: number;
  /** Median pitch, semitones above 55 Hz. */
  pitchSt: number | null;
  embedding: number[] | null;
  embeddingModel: string | null;
  createdAt: Date;
  /** Where the sample is. */
  absPath: string;
};

export type NewVoiceDesign = {
  /** The mod's game id; folded into the reference game key here. */
  game: string | null | undefined;
  origin: VoiceDesignOrigin;
  /** The sample as FLAC. */
  audio: Buffer;
  durationSec: number;
  label?: string;
  instruct?: string | null;
  refText?: string | null;
  pitchSt?: number | null;
  embedding?: readonly number[] | null;
  embeddingModel?: string | null;
};

export type AssignedVoiceDesign = {
  speakerKey: string;
  design: VoiceDesign;
  /** Speaker similarity of the design to the original actor, when it was measured. */
  actorSimilarity: number | null;
  actorPitchSt: number | null;
  /** Put over every finished take of the speaker; null for a plain voice. */
  effect: SpeakerEffect | null;
  /** The chain voice-fx matched to the speaker's originals, whether or not it is the effect. */
  matchedEffect: MatchedEffect | null;
  assignedAt: Date;
};

/** An effect chain matched by voice-fx to a speaker's original takes (`/v1/match-effect`). */
export type MatchedEffect = {
  chain: VoiceEffectStep[];
  /** The voice whose converted clips stood in for the new voice in the fit. */
  designId: number;
  /** AFx-Rep style distance of the new voice to the originals without and with the chain. */
  distanceBefore: number;
  distanceAfter: number;
  /** Effect blocks the fit kept, with their strength 0–1. */
  blocks: Record<string, number>;
  /** What produced the chain (`afx-rep-…`, `cma-sparse-1`). */
  model: string;
  fitter: string;
  /** The options the fit ran with, as the service reports them. */
  options: Record<string, unknown>;
  /** Original files (SHA-1) the fit was given. */
  sources: string[];
  seconds: number;
  matchedAt: string;
};

const isMatchedEffect = (value: unknown): value is MatchedEffect =>
  value != null &&
  typeof value === 'object' &&
  Array.isArray((value as MatchedEffect).chain) &&
  (value as MatchedEffect).chain.every((step) => typeof step?.type === 'string');

type DesignRow = {
  id: string;
  game: string;
  origin: VoiceDesignOrigin;
  label: string;
  instruct: string | null;
  ref_text: string | null;
  audio_sha1: string;
  file_size: string;
  duration_sec: number;
  pitch_st: number | null;
  embedding: number[] | null;
  embedding_model: string | null;
  created_at: Date;
};

const DESIGN_COLUMNS = `d.id, d.game, d.origin, d.label, d.instruct, d.ref_text, d.audio_sha1,
  d.file_size, d.duration_sec, d.pitch_st, d.embedding, d.embedding_model, d.created_at`;

const fromRow = (row: DesignRow): VoiceDesign => ({
  id: Number(row.id),
  game: row.game,
  origin: row.origin,
  label: row.label,
  instruct: row.instruct,
  refText: row.ref_text,
  audioSha1: row.audio_sha1,
  fileSize: Number(row.file_size),
  durationSec: Number(row.duration_sec),
  pitchSt: row.pitch_st == null ? null : Number(row.pitch_st),
  embedding: row.embedding == null ? null : row.embedding.map(Number),
  embeddingModel: row.embedding_model,
  createdAt: row.created_at,
  absPath: voiceDesignAudioPath({ game: row.game, designId: row.id }),
});

/** Speaker keys are matched without case, as voice references are. */
export const designSpeakerKey = (speakerKey: string): string => speakerKey.trim().toLowerCase();

/** Keep a new voice: the row first (it names the file), then the sample. */
export const createVoiceDesign = async (db: Tx, input: NewVoiceDesign): Promise<VoiceDesign> => {
  if (input.audio.length === 0) throw new Error('A voice design needs a sample');
  const { rows } = await db.query<DesignRow>(
    `INSERT INTO voice_designs AS d (
       game, origin, label, instruct, ref_text, audio_sha1, file_size, duration_sec,
       pitch_st, embedding, embedding_model
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::real[], $11)
     RETURNING ${DESIGN_COLUMNS}`,
    [
      referenceGameKey(input.game),
      input.origin,
      input.label?.trim() ?? '',
      input.instruct?.trim() || null,
      input.refText?.trim() || null,
      sha1Hex(input.audio),
      input.audio.length,
      input.durationSec,
      input.pitchSt ?? null,
      input.embedding ? [...input.embedding] : null,
      input.embeddingModel ?? null,
    ],
  );
  const design = fromRow(rows[0]!);
  try {
    await writeBufferAtomic(design.absPath, input.audio);
  } catch (err) {
    // A row without its sample is a voice nothing can be converted into.
    await db.query(`DELETE FROM voice_designs WHERE id = $1`, [design.id]).catch(() => undefined);
    throw err;
  }
  return design;
};

export const getVoiceDesign = async (db: Tx, id: number): Promise<VoiceDesign | null> => {
  const { rows } = await db.query<DesignRow>(
    `SELECT ${DESIGN_COLUMNS} FROM voice_designs d WHERE d.id = $1`,
    [id],
  );
  return rows[0] ? fromRow(rows[0]) : null;
};

/** Every voice of a game, newest first. */
export const listVoiceDesigns = async (
  db: Tx,
  game: string | null | undefined,
): Promise<VoiceDesign[]> => {
  const { rows } = await db.query<DesignRow>(
    `SELECT ${DESIGN_COLUMNS} FROM voice_designs d WHERE d.game = $1 ORDER BY d.id DESC`,
    [referenceGameKey(game)],
  );
  return rows.map(fromRow);
};

export const renameVoiceDesign = async (db: Tx, id: number, label: string): Promise<boolean> => {
  const result = await db.query(`UPDATE voice_designs SET label = $2 WHERE id = $1`, [
    id,
    label.trim(),
  ]);
  return (result.rowCount ?? 0) > 0;
};

/**
 * Remove a voice with its sample and everything converted into it. A voice a
 * speaker still has is not removed (`assigned`): the speaker is given another
 * voice, or none, first.
 */
export const deleteVoiceDesign = async (
  db: Tx,
  id: number,
): Promise<'deleted' | 'assigned' | 'missing'> => {
  const design = await getVoiceDesign(db, id);
  if (!design) return 'missing';
  const result = await db.query(
    `DELETE FROM voice_designs d
      WHERE d.id = $1
        AND NOT EXISTS (SELECT 1 FROM voice_design_assignments a WHERE a.design_id = d.id)`,
    [id],
  );
  if ((result.rowCount ?? 0) === 0) return 'assigned';
  await fs.promises.unlink(design.absPath).catch(() => undefined);
  await fs.promises
    .rm(convertedClipsDir({ game: design.game, designId: design.id }), {
      recursive: true,
      force: true,
    })
    .catch(() => undefined);
  return 'deleted';
};

/**
 * Give a speaker a voice of the same game; a voice the speaker had is replaced.
 * The speaker's effect stays: it says what the speaker is, not which voice.
 */
export const assignVoiceDesign = async (
  db: Tx,
  input: {
    game: string | null | undefined;
    speakerKey: string;
    designId: number;
    actorSimilarity?: number | null;
    actorPitchSt?: number | null;
  },
): Promise<void> => {
  const game = referenceGameKey(input.game);
  const speakerKey = designSpeakerKey(input.speakerKey);
  if (!speakerKey) throw new Error('A voice is assigned to a speaker key');
  const result = await db.query(
    `INSERT INTO voice_design_assignments (
       game, speaker_key, design_id, actor_similarity, actor_pitch_st
     )
     SELECT d.game, $2::text, d.id, $4::double precision, $5::double precision
       FROM voice_designs d WHERE d.id = $3 AND d.game = $1
     ON CONFLICT (game, speaker_key) DO UPDATE SET
       design_id = EXCLUDED.design_id,
       actor_similarity = EXCLUDED.actor_similarity,
       actor_pitch_st = EXCLUDED.actor_pitch_st,
       assigned_at = NOW()`,
    [game, speakerKey, input.designId, input.actorSimilarity ?? null, input.actorPitchSt ?? null],
  );
  if ((result.rowCount ?? 0) === 0) {
    throw new Error(`Voice design ${input.designId} does not exist for game ${game}`);
  }
};

export const unassignVoiceDesign = async (
  db: Tx,
  game: string | null | undefined,
  speakerKey: string,
): Promise<boolean> => {
  const result = await db.query(
    `DELETE FROM voice_design_assignments WHERE game = $1 AND speaker_key = $2`,
    [referenceGameKey(game), designSpeakerKey(speakerKey)],
  );
  return (result.rowCount ?? 0) > 0;
};

/**
 * Switch a speaker's effect on (`creature`, `matched`) or off (null). Only a
 * speaker with a voice has one, and `matched` only once a chain was matched;
 * false otherwise. With `forgetMatched` the matched chain is deleted too, so
 * the effect cannot be `matched` then.
 */
export const setVoiceDesignEffect = async (
  db: Tx,
  game: string | null | undefined,
  speakerKey: string,
  effect: SpeakerEffect | null,
  options: { forgetMatched?: boolean } = {},
): Promise<boolean> => {
  const forget = options.forgetMatched === true;
  const result = await db.query(
    `UPDATE voice_design_assignments
        SET effect = $3,
            matched_effect = CASE WHEN $4::boolean THEN NULL ELSE matched_effect END
      WHERE game = $1 AND speaker_key = $2
        AND ($3::text IS DISTINCT FROM 'matched' OR (matched_effect IS NOT NULL AND NOT $4::boolean))`,
    [referenceGameKey(game), designSpeakerKey(speakerKey), effect, forget],
  );
  return (result.rowCount ?? 0) > 0;
};

/**
 * Keep the chain matched to a speaker's originals; with `switchOn` it becomes
 * the speaker's effect too. A chain matched before is replaced. False when the
 * speaker has no voice (any more).
 */
export const saveMatchedEffect = async (
  db: Tx,
  game: string | null | undefined,
  speakerKey: string,
  matched: MatchedEffect,
  switchOn: boolean,
): Promise<boolean> => {
  const result = await db.query(
    `UPDATE voice_design_assignments
        SET matched_effect = $3::jsonb,
            effect = CASE WHEN $4::boolean THEN 'matched' ELSE effect END
      WHERE game = $1 AND speaker_key = $2`,
    [referenceGameKey(game), designSpeakerKey(speakerKey), JSON.stringify(matched), switchOn],
  );
  return (result.rowCount ?? 0) > 0;
};

/**
 * The voices the speakers of a game have, keyed by {@link designSpeakerKey}.
 * With `speakerKeys` only those are looked up; a speaker without a voice is
 * simply absent.
 */
export const findAssignedVoiceDesigns = async (
  db: Tx,
  game: string | null | undefined,
  speakerKeys?: readonly string[],
): Promise<Map<string, AssignedVoiceDesign>> => {
  const keys = speakerKeys ? [...new Set(speakerKeys.map(designSpeakerKey))] : null;
  const { rows } = await db.query<
    DesignRow & {
      speaker_key: string;
      actor_similarity: number | null;
      actor_pitch_st: number | null;
      effect: string | null;
      matched_effect: unknown;
      assigned_at: Date;
    }
  >(
    `SELECT a.speaker_key, a.actor_similarity, a.actor_pitch_st, a.effect, a.matched_effect,
            a.assigned_at,
            ${DESIGN_COLUMNS}
       FROM voice_design_assignments a
       JOIN voice_designs d ON d.id = a.design_id
      WHERE a.game = $1 AND ($2::text[] IS NULL OR a.speaker_key = ANY($2::text[]))`,
    [referenceGameKey(game), keys],
  );
  return new Map(
    rows.map((row) => {
      const matchedEffect = isMatchedEffect(row.matched_effect) ? row.matched_effect : null;
      return [
        row.speaker_key,
        {
          speakerKey: row.speaker_key,
          design: fromRow(row),
          actorSimilarity: row.actor_similarity == null ? null : Number(row.actor_similarity),
          actorPitchSt: row.actor_pitch_st == null ? null : Number(row.actor_pitch_st),
          // An effect this build does not know is no effect: its takes read stale, not wrong.
          // So is `matched` without a chain to run.
          effect:
            isSpeakerEffect(row.effect) && (row.effect !== 'matched' || matchedEffect)
              ? row.effect
              : null,
          matchedEffect,
          assignedAt: row.assigned_at,
        },
      ];
    }),
  );
};
