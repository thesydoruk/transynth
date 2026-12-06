/**
 * Converted clips: an original line spoken in a designed voice.
 *
 * Seed-VC turns the actor's take into the designed voice and keeps the
 * performance; that clip, not the actor's, is what Fish Speech clones for the
 * translated take. It is kept as FLAC, keyed by the original file's SHA-1, the
 * design and the conversion settings, so one line is converted once for every
 * mod that carries it, and it can be listened to.
 *
 * Rows live in `voice_converted_clips`, files under `_designed_voice/` in mod
 * storage (`convertedClipPath`).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { CONFIG } from '../../config';
import type { Tx } from '../../db';
import { referenceGameKey } from '../../games/referenceKey';
import { convertedClipPath } from '../../modStorage';
import { VOICE_STEMS_VERSION } from '../stems/manifest';
import { writeBufferAtomic } from './atomicWrite';

export type VoiceConversionSettings = {
  /** Diffusion steps of the conversion. */
  steps: number;
};

export const VOICE_CONVERSION_DEFAULTS: VoiceConversionSettings = { steps: 30 };

/**
 * What the service converts with, apart from the settings sent to it. Raise the
 * number when the service's model or its fixed settings change, and every
 * stored clip becomes one of an older version. The clip is converted from the
 * take's clean voice, so a new separation makes it older too.
 */
const CONVERSION_ENGINE = 'seed-vc-f0-44k/1';

/** Identity of a conversion: clips of one version are interchangeable. */
export const voiceConversionVersion = (
  settings: VoiceConversionSettings = VOICE_CONVERSION_DEFAULTS,
): string =>
  crypto
    .createHash('sha256')
    .update(`${CONVERSION_ENGINE}|stems=${VOICE_STEMS_VERSION}|steps=${settings.steps}`)
    .digest('hex');

export type ConvertedClipSet = {
  /** The mod's game id; folded into the reference game key here. */
  game: string | null | undefined;
  designId: number;
  vcVersion: string;
};

export type StoredConvertedClip = {
  sourceSha1: string;
  durationSec: number | null;
  absPath: string;
};

/** Stored clips for these original files, keyed by lower-cased SHA-1. A row whose file is gone is left out. */
export const findConvertedClips = async (
  db: Tx,
  query: ConvertedClipSet & { sourceSha1s: readonly string[] },
): Promise<Map<string, StoredConvertedClip>> => {
  const out = new Map<string, StoredConvertedClip>();
  const game = referenceGameKey(query.game);
  const vcVersion = query.vcVersion.toLowerCase();
  const sha1s = [...new Set(query.sourceSha1s.map((sha1) => sha1.trim().toLowerCase()))];
  for (let i = 0; i < sha1s.length; i += CONFIG.dbChunkSize) {
    const { rows } = await db.query<{ source_sha1: string; duration_sec: number | null }>(
      `SELECT source_sha1, duration_sec FROM voice_converted_clips
        WHERE game = $1 AND design_id = $2 AND vc_version = $3 AND source_sha1 = ANY($4::text[])`,
      [game, query.designId, vcVersion, sha1s.slice(i, i + CONFIG.dbChunkSize)],
    );
    for (const row of rows) {
      let absPath: string;
      try {
        absPath = convertedClipPath({
          game,
          designId: query.designId,
          sourceSha1: row.source_sha1,
          vcVersion,
        });
      } catch {
        continue;
      }
      if (!fs.existsSync(absPath)) continue;
      out.set(row.source_sha1, {
        sourceSha1: row.source_sha1,
        durationSec: row.duration_sec == null ? null : Number(row.duration_sec),
        absPath,
      });
    }
  }
  return out;
};

/** Keep a converted clip (FLAC); a clip already stored under the key is replaced. */
export const saveConvertedClip = async (
  db: Tx,
  input: ConvertedClipSet & { sourceSha1: string; audio: Buffer; durationSec?: number | null },
): Promise<string> => {
  if (input.audio.length === 0) throw new Error('A converted clip needs audio');
  const game = referenceGameKey(input.game);
  const sourceSha1 = input.sourceSha1.trim().toLowerCase();
  const vcVersion = input.vcVersion.toLowerCase();
  const dest = convertedClipPath({ game, designId: input.designId, sourceSha1, vcVersion });
  await writeBufferAtomic(dest, input.audio);
  await db.query(
    `INSERT INTO voice_converted_clips (
       game, source_sha1, design_id, vc_version, file_size, duration_sec
     ) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (game, source_sha1, design_id, vc_version) DO UPDATE SET
       file_size = EXCLUDED.file_size,
       duration_sec = EXCLUDED.duration_sec,
       created_at = NOW()`,
    [
      game,
      sourceSha1,
      input.designId,
      vcVersion,
      input.audio.length,
      Number.isFinite(input.durationSec ?? Number.NaN) ? input.durationSec : null,
    ],
  );
  return dest;
};

/** How many clips of this version a design has. */
export const countConvertedClips = async (db: Tx, set: ConvertedClipSet): Promise<number> => {
  const { rows } = await db.query<{ n: string }>(
    `SELECT COUNT(*) AS n FROM voice_converted_clips
      WHERE game = $1 AND design_id = $2 AND vc_version = $3`,
    [referenceGameKey(set.game), set.designId, set.vcVersion.toLowerCase()],
  );
  return Number(rows[0]?.n ?? 0);
};
