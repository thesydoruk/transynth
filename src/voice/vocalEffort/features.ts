/**
 * Acoustic cues of vocal effort in one clip — how hard the actor is pushing.
 *
 * Loudness is useless here: shipped voice files are level-normalized, so a
 * shout and a murmur carry the same RMS. What survives normalization is the
 * way the voice changes when it is raised:
 *
 *   - pitch climbs (F0 median),
 *   - the spectrum flattens, i.e. more energy sits in the high band.
 *
 * Both are only meaningful against the same speaker's ordinary speech, so the
 * numbers here are raw; `baseline.ts` turns them into z-scores per speaker.
 *
 * The clip is measured by the voice-fx service (`POST /v1/measure-take`, see
 * github.com/thesydoruk/voice-fx): Praat's pitch tracker and the brightness of the voiced
 * frames, with more spectral measures beside them that no rule reads yet.
 * Nothing is measured in this process. The trackers written here before read a
 * low rough voice wrong: the first autocorrelation peak put Strong's calm lines
 * at 187 Hz with a spread of 8.7 semitones, where he speaks at about 83 Hz; a
 * YIN got 82 % of takes within a semitone of the pitch two other Praat trackers
 * agree on (982 takes of fourteen Fallout 4 voices), Praat's own 88 %.
 *
 * On the 160 lines labelled by ear the rules of `decide.ts` tag, from these
 * measures, 21 of 22 shouts, 27 of 69 raised voices and 1 of 69 calm lines
 * ("Hey, look at that.", `loud`); from the YIN's 20, 29 and none. Cued lines
 * tagged `shouting`: Strong 52 %, CrSuperMutant 49 %, CrSuperMutant02 35 %,
 * CrSuperMutant03 83 %, the raiders 84 and 87 %.
 */

/**
 * The set of measures the rules of `decide.ts` were checked against. A take
 * measured by another analyzer is measured again, and an analysis refuses to
 * start against a service that answers with a different one.
 */
export const EFFORT_ANALYZER = 'praat-ac-1';

/** Everything the service reported for a take, by its own names (`f0_median_hz`, …). */
export type TakeMeasures = Record<string, number | null>;

export type EffortFeatures = {
  /** Median pitch of the voiced frames, in semitones above 100 Hz. */
  f0MedianSt: number;
  /**
   * High-band emphasis of the voiced frames in dB: energy of the first
   * difference over total energy. Unvoiced frames are left out, or sibilants
   * and breath would pass for a pushed voice.
   */
  brightnessDb: number;
  /** Voiced frames over active frames; low values mean the pitch is not to be trusted. */
  voicedRatio: number;
};

const hzToSemitones = (hz: number): number => 12 * Math.log2(hz / 100);

/**
 * The three numbers the rules read, out of a take's measures; null when the
 * take held too little speech to measure.
 *
 * @example
 * effortFeaturesOf({ f0_median_hz: 200, brightness_db: -6.1, voiced_ratio: 0.7 });
 * // { f0MedianSt: 12, brightnessDb: -6.1, voicedRatio: 0.7 }
 */
export const effortFeaturesOf = (measures: TakeMeasures | null): EffortFeatures | null => {
  const hz = measures?.f0_median_hz;
  const brightnessDb = measures?.brightness_db;
  if (hz == null || !(hz > 0) || brightnessDb == null || !Number.isFinite(brightnessDb)) {
    return null;
  }
  return {
    f0MedianSt: hzToSemitones(hz),
    brightnessDb,
    voicedRatio: measures?.voiced_ratio ?? 0,
  };
};
