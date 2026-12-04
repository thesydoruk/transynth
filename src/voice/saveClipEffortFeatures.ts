/**
 * Write measured features of original takes while an analysis is still running.
 *
 * Only the measurement is written: a take that already has a row keeps its
 * strength and tag (a forced re-measure must not drop the tags in force if it
 * is killed half way), and a new take gets NULL for both, which reads as "no
 * tag" until the analysis plans the whole mod at its end.
 */
import type { Tx } from '../db';
import type { EffortFeatures, TakeMeasures } from './vocalEffort';
import { normalizeVoiceOrigin } from './voiceOrigin';
import { normalizeVoiceSpeakerKey } from './voiceSynthesisState';

export type ClipEffortFeaturesRow = {
  speakerKey: string;
  lineKey: string;
  variant: number;
  originPlugin?: string | null;
  /** Null when the take held too little speech to measure. */
  features: EffortFeatures | null;
  /** The analyzer that measured the take; a take measured by another one is measured again. */
  analyzer: string;
  /** Everything the analyzer reported, by its own names. */
  measures: TakeMeasures | null;
};

export const saveClipEffortFeatures = async (
  db: Tx,
  modId: number,
  rows: readonly ClipEffortFeaturesRow[],
): Promise<void> => {
  if (rows.length === 0) return;
  await db.query(
    `INSERT INTO voice_clip_effort (
       mod_id, origin_plugin, speaker_key, line_key, variant,
       f0_median_st, brightness_db, voiced_ratio, analyzer, measures, analyzed_at
     )
     SELECT $1, t.origin_plugin, t.speaker_key, t.line_key, t.variant,
            t.f0_median_st, t.brightness_db, t.voiced_ratio, t.analyzer, t.measures::jsonb, NOW()
       FROM UNNEST(
         $2::text[], $3::text[], $4::text[], $5::int[],
         $6::float8[], $7::float8[], $8::float8[], $9::text[], $10::text[]
       ) AS t(origin_plugin, speaker_key, line_key, variant,
              f0_median_st, brightness_db, voiced_ratio, analyzer, measures)
     ON CONFLICT (mod_id, origin_plugin, speaker_key, line_key, variant)
     DO UPDATE SET
       f0_median_st = EXCLUDED.f0_median_st,
       brightness_db = EXCLUDED.brightness_db,
       voiced_ratio = EXCLUDED.voiced_ratio,
       analyzer = EXCLUDED.analyzer,
       measures = EXCLUDED.measures,
       analyzed_at = NOW()`,
    [
      modId,
      rows.map((row) => normalizeVoiceOrigin(row.originPlugin)),
      rows.map((row) => normalizeVoiceSpeakerKey(row.speakerKey)),
      rows.map((row) => row.lineKey.toUpperCase()),
      rows.map((row) => row.variant),
      rows.map((row) => row.features?.f0MedianSt ?? null),
      rows.map((row) => row.features?.brightnessDb ?? null),
      rows.map((row) => row.features?.voicedRatio ?? null),
      rows.map((row) => row.analyzer),
      rows.map((row) => (row.measures ? JSON.stringify(row.measures) : null)),
    ],
  );
};
