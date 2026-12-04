import {
  GAME_TTS_MATCH_DEFAULTS,
  gameTtsMatchFor,
  normalizeGameTtsSettings,
} from '../gameTtsSettings';

describe('normalizeGameTtsSettings', () => {
  it('returns an empty map for missing or invalid values', () => {
    expect(normalizeGameTtsSettings(undefined)).toEqual({});
    expect(normalizeGameTtsSettings(null)).toEqual({});
    expect(normalizeGameTtsSettings([])).toEqual({});
    expect(normalizeGameTtsSettings('fo4')).toEqual({});
  });

  it('keeps valid per-game flags and fills missing booleans', () => {
    expect(
      normalizeGameTtsSettings({
        fo4: { matchLoudness: false },
        disco: {
          matchLoudness: true,
          matchTiming: false,
          effortTags: false,
          soundTags: false,
          voiceSource: 'original',
        },
        '': {
          matchLoudness: false,
          matchTiming: false,
          effortTags: false,
          soundTags: false,
          voiceSource: 'original',
        },
        bad: 'nope',
      }),
    ).toEqual({
      fo4: {
        matchLoudness: false,
        matchTiming: true,
        effortTags: false,
        soundTags: false,
        voiceSource: 'original',
      },
      disco: {
        matchLoudness: true,
        matchTiming: false,
        effortTags: false,
        soundTags: false,
        voiceSource: 'original',
      },
    });
  });
});

describe('gameTtsMatchFor', () => {
  it('uses defaults when the game is missing from the map', () => {
    expect(gameTtsMatchFor({}, 'fo4')).toEqual(GAME_TTS_MATCH_DEFAULTS);
    expect(
      gameTtsMatchFor(
        {
          fo4: {
            matchLoudness: false,
            matchTiming: false,
            effortTags: false,
            soundTags: false,
            voiceSource: 'original',
          },
        },
        'disco',
      ),
    ).toEqual(GAME_TTS_MATCH_DEFAULTS);
    expect(
      gameTtsMatchFor(
        {
          fo4: {
            matchLoudness: false,
            matchTiming: true,
            effortTags: false,
            soundTags: false,
            voiceSource: 'original',
          },
        },
        null,
      ),
    ).toEqual(GAME_TTS_MATCH_DEFAULTS);
  });

  it('returns the stored flags for that game', () => {
    expect(
      gameTtsMatchFor(
        {
          fo4: {
            matchLoudness: false,
            matchTiming: false,
            effortTags: true,
            soundTags: true,
            voiceSource: 'designed',
          },
        },
        'fo4',
      ),
    ).toEqual({
      matchLoudness: false,
      matchTiming: false,
      effortTags: true,
      soundTags: true,
      voiceSource: 'designed',
    });
  });

  it('keeps a known voice source and falls back to the original voices otherwise', () => {
    expect(normalizeGameTtsSettings({ fo4: { voiceSource: 'designed' } }).fo4?.voiceSource).toBe(
      'designed',
    );
    expect(normalizeGameTtsSettings({ fo4: { voiceSource: 'cloned' } }).fo4?.voiceSource).toBe(
      'original',
    );
    expect(normalizeGameTtsSettings({ fo4: {} }).fo4?.voiceSource).toBe('original');
  });

  it('keeps sound tags off until a game switches them on', () => {
    expect(GAME_TTS_MATCH_DEFAULTS.soundTags).toBe(false);
    expect(normalizeGameTtsSettings({ fo4: { soundTags: true } }).fo4?.soundTags).toBe(true);
    expect(normalizeGameTtsSettings({ fo4: { soundTags: 1 } }).fo4?.soundTags).toBe(false);
  });

  it('keeps effort tags off until a game switches them on', () => {
    expect(GAME_TTS_MATCH_DEFAULTS.effortTags).toBe(false);
    expect(normalizeGameTtsSettings({ fo4: { effortTags: true } }).fo4?.effortTags).toBe(true);
    expect(normalizeGameTtsSettings({ fo4: { effortTags: 'yes' } }).fo4?.effortTags).toBe(false);
  });
});
