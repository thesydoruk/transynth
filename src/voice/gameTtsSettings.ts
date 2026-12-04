/**
 * Per-game xtts-engine match flags (loudness / timing).
 *
 * Stored as project setting `voice.game_tts`: a map of game id → flags.
 * Missing games fall back to both flags on.
 */

export const VOICE_SOURCES = ['original', 'designed'] as const;
export type VoiceSource = (typeof VOICE_SOURCES)[number];

export type GameTtsMatchSettings = {
  matchLoudness: boolean;
  matchTiming: boolean;
  /**
   * Send the vocal-effort tag of a line's original take (`[shouting]`, `[loud]`,
   * `[whisper]`) with its text. Off unless switched on: the takes of tagged lines go stale
   * the moment it is turned on, and only mods that were analyzed have tags.
   */
  effortTags: boolean;
  /**
   * Send an S2 sound tag (`[sigh]`, `[chuckle]`, `[laughing]`, `[clearing throat]`,
   * `[coughing]`, `[inhale]`) where a line's text marks the sound (`soundTags.ts`). Off
   * unless switched on: the takes of such lines go stale the moment it is turned on.
   */
  soundTags: boolean;
  /**
   * Whose voice a take is cloned from: the original actor's take (`original`), or that
   * take converted into the voice designed for its speaker (`designed`,
   * `src/voice/designed`). Every take of the game goes stale when this is switched.
   */
  voiceSource: VoiceSource;
};

export type GameTtsSettingsMap = Record<string, GameTtsMatchSettings>;

export const GAME_TTS_MATCH_DEFAULTS: GameTtsMatchSettings = {
  matchLoudness: true,
  matchTiming: true,
  effortTags: false,
  soundTags: false,
  voiceSource: 'original',
};

const asBoolean = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback;

/** Drop invalid entries; fill missing booleans from defaults. */
export const normalizeGameTtsSettings = (value: unknown): GameTtsSettingsMap => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: GameTtsSettingsMap = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const gameId = key.trim();
    if (!gameId || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    out[gameId] = {
      matchLoudness: asBoolean(row.matchLoudness, GAME_TTS_MATCH_DEFAULTS.matchLoudness),
      matchTiming: asBoolean(row.matchTiming, GAME_TTS_MATCH_DEFAULTS.matchTiming),
      effortTags: asBoolean(row.effortTags, GAME_TTS_MATCH_DEFAULTS.effortTags),
      soundTags: asBoolean(row.soundTags, GAME_TTS_MATCH_DEFAULTS.soundTags),
      voiceSource: row.voiceSource === 'designed' ? 'designed' : 'original',
    };
  }
  return out;
};

/** Resolve match flags for one game; unknown or omitted games use defaults. */
export const gameTtsMatchFor = (
  map: GameTtsSettingsMap | undefined,
  game: string | null | undefined,
): GameTtsMatchSettings => {
  if (!game) return GAME_TTS_MATCH_DEFAULTS;
  return map?.[game] ?? GAME_TTS_MATCH_DEFAULTS;
};
