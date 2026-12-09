/**
 * Stored sound events of a mod's original takes (`voice_clip_sound_events`).
 *
 * One row per take a model has listened to, found something or not. Keys are
 * {@link voiceSynthesisStateKey}s, the same as the synthesis stamps of the takes.
 */
import type { Tx } from '../../db';
import { normalizeVoiceOrigin } from '../voiceOrigin';
import { normalizeVoiceSpeakerKey, voiceSynthesisStateKey } from '../voiceSynthesisState';
import { SOUND_EVENT_MIN_SCORE, SOUND_EVENT_MODEL, type SoundEvent } from './soundKinds';

export type ClipSoundEventsRow = {
  speakerKey: string;
  lineKey: string;
  variant: number;
  originPlugin?: string | null;
  events: SoundEvent[];
  /** What was sent: the take's separated voice, or the file as it is. */
  source: 'voice' | 'original';
};

type StoredRow = {
  origin_plugin: string;
  speaker_key: string;
  line_key: string;
  variant: number;
  events: SoundEvent[];
};

const SAVE_CHUNK = 2000;

/** Keys of the takes `model` has already listened to (one speaker's, when given). */
export const loadAnalyzedSoundTakes = async (
  db: Tx,
  modId: number,
  model: string = SOUND_EVENT_MODEL,
): Promise<Set<string>> => {
  const { rows } = await db.query<Omit<StoredRow, 'events'>>(
    `SELECT origin_plugin, speaker_key, line_key, variant
       FROM voice_clip_sound_events WHERE mod_id = $1 AND model = $2`,
    [modId, model],
  );
  return new Set(
    rows.map((row) =>
      voiceSynthesisStateKey(row.speaker_key, row.line_key, row.variant, row.origin_plugin),
    ),
  );
};

export const saveClipSoundEvents = async (
  db: Tx,
  modId: number,
  rows: readonly ClipSoundEventsRow[],
  model: string = SOUND_EVENT_MODEL,
  minScore: number = SOUND_EVENT_MIN_SCORE,
): Promise<void> => {
  for (let start = 0; start < rows.length; start += SAVE_CHUNK) {
    const chunk = rows.slice(start, start + SAVE_CHUNK);
    await db.query(
      `INSERT INTO voice_clip_sound_events (
         mod_id, origin_plugin, speaker_key, line_key, variant, events, model, min_score, source, analyzed_at
       )
       SELECT $1, t.origin_plugin, t.speaker_key, t.line_key, t.variant, t.events::jsonb, $8, $9, t.source, NOW()
         FROM UNNEST($2::text[], $3::text[], $4::text[], $5::int[], $6::text[], $7::text[])
           AS t(origin_plugin, speaker_key, line_key, variant, events, source)
       ON CONFLICT (mod_id, origin_plugin, speaker_key, line_key, variant)
       DO UPDATE SET events = EXCLUDED.events, model = EXCLUDED.model,
                     min_score = EXCLUDED.min_score, source = EXCLUDED.source, analyzed_at = NOW()`,
      [
        modId,
        chunk.map((row) => normalizeVoiceOrigin(row.originPlugin)),
        chunk.map((row) => normalizeVoiceSpeakerKey(row.speakerKey)),
        chunk.map((row) => row.lineKey.toUpperCase()),
        chunk.map((row) => row.variant),
        chunk.map((row) => JSON.stringify(row.events)),
        chunk.map((row) => row.source),
        model,
        minScore,
      ],
    );
  }
};

/** One speaker's analyzed takes: key → events (empty when nothing was heard). */
export const loadSpeakerSoundEvents = async (
  db: Tx,
  modId: number,
  speakerKey: string,
): Promise<Map<string, SoundEvent[]>> => {
  const { rows } = await db.query<StoredRow>(
    `SELECT origin_plugin, speaker_key, line_key, variant, events
       FROM voice_clip_sound_events
      WHERE mod_id = $1 AND LOWER(speaker_key) = LOWER($2)`,
    [modId, normalizeVoiceSpeakerKey(speakerKey)],
  );
  return new Map(
    rows.map((row) => [
      voiceSynthesisStateKey(row.speaker_key, row.line_key, row.variant, row.origin_plugin),
      Array.isArray(row.events) ? row.events : [],
    ]),
  );
};
