/**
 * The database's record of separations, for counting and for the review flags.
 *
 * The files and `stems.json` are what synthesis reads (`readVoiceStems`); a row
 * here says a separation exists and how it came out, so a mod's lines can be
 * filtered by "main speaker uncertain" or "another voice speaks" without
 * opening thousands of manifests. A row is written after the manifest it
 * describes and is keyed by the version, which is what lets a mod-wide job ask
 * here what is already separated (`separatedSources`).
 */
import { CONFIG } from '../../config';
import type { Tx } from '../../db';
import type { VoiceStemFlags, VoiceStemsManifest } from './manifest';

export const saveVoiceStemsRow = async (db: Tx, manifest: VoiceStemsManifest): Promise<void> => {
  await db.query(
    `INSERT INTO voice_source_stems (
       source_sha1, version, main_speaker, speaker_count, duration_sec,
       main_uncertain, other_speaks, no_speaker
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (source_sha1, version) DO UPDATE SET
       main_speaker = EXCLUDED.main_speaker,
       speaker_count = EXCLUDED.speaker_count,
       duration_sec = EXCLUDED.duration_sec,
       main_uncertain = EXCLUDED.main_uncertain,
       other_speaks = EXCLUDED.other_speaks,
       no_speaker = EXCLUDED.no_speaker,
       created_at = NOW()`,
    [
      manifest.sourceSha1,
      manifest.version.toLowerCase(),
      manifest.mainSpeaker,
      manifest.speakers.length,
      manifest.durationSec,
      manifest.flags.mainUncertain,
      manifest.flags.otherSpeaks,
      manifest.flags.noSpeaker,
    ],
  );
};

export type VoiceStemsRow = { speakerCount: number; flags: VoiceStemFlags };

/** Separations of this version for these files, keyed by lower-cased SHA-1. */
export const findVoiceStemsRows = async (
  db: Tx,
  version: string,
  sourceSha1s: readonly string[],
): Promise<Map<string, VoiceStemsRow>> => {
  const out = new Map<string, VoiceStemsRow>();
  const sha1s = [...new Set(sourceSha1s.map((sha1) => sha1.trim().toLowerCase()))];
  for (let i = 0; i < sha1s.length; i += CONFIG.dbChunkSize) {
    const { rows } = await db.query<{
      source_sha1: string;
      speaker_count: number;
      main_uncertain: boolean;
      other_speaks: boolean;
      no_speaker: boolean;
    }>(
      `SELECT source_sha1, speaker_count, main_uncertain, other_speaks, no_speaker
         FROM voice_source_stems
        WHERE version = $1 AND source_sha1 = ANY($2::text[])`,
      [version.toLowerCase(), sha1s.slice(i, i + CONFIG.dbChunkSize)],
    );
    for (const row of rows) {
      out.set(row.source_sha1, {
        speakerCount: Number(row.speaker_count),
        flags: {
          mainUncertain: row.main_uncertain,
          otherSpeaks: row.other_speaks,
          noSpeaker: row.no_speaker,
        },
      });
    }
  }
  return out;
};
