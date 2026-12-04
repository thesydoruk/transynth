import { buildSpeakerBaseline, effortZScores } from '../baseline';
import { applyEffortTag, decideVocalEffort, hasEffortCue, markedEffortTag } from '../decide';
import { effortFeaturesOf, type EffortFeatures } from '../features';

const semitonesToHz = (st: number): number => 100 * Math.pow(2, st / 12);

/**
 * A clip as the analysis service would measure it: `f0` is its median pitch in
 * Hz, `rolloff` how fast the overtones fade (small = bright, pushed voice) —
 * about 12.5 dB of brightness for each unit, as harmonic tones measure.
 */
const features = (f0: number, rolloff: number): EffortFeatures => {
  const result = effortFeaturesOf({
    f0_median_hz: f0,
    brightness_db: 3.3 - 12.5 * rolloff,
    voiced_ratio: 1,
  });
  if (!result) throw new Error('expected features');
  return result;
};

describe('effortFeaturesOf', () => {
  it('reads the pitch in semitones above 100 Hz and the brightness as it is', () => {
    expect(effortFeaturesOf({ f0_median_hz: 200, brightness_db: -6.1, voiced_ratio: 0.7 })).toEqual(
      { f0MedianSt: 12, brightnessDb: -6.1, voicedRatio: 0.7 },
    );
    expect(effortFeaturesOf({ f0_median_hz: 50, brightness_db: -9 })).toEqual({
      f0MedianSt: -12,
      brightnessDb: -9,
      voicedRatio: 0,
    });
  });

  it('has nothing to say of a take the service could not measure', () => {
    expect(effortFeaturesOf(null)).toBeNull();
    expect(effortFeaturesOf({})).toBeNull();
    expect(effortFeaturesOf({ f0_median_hz: null, brightness_db: -6 })).toBeNull();
    expect(effortFeaturesOf({ f0_median_hz: 0, brightness_db: -6 })).toBeNull();
    expect(effortFeaturesOf({ f0_median_hz: 180, brightness_db: null })).toBeNull();
  });
});

describe('speaker baseline', () => {
  const calm = [118, 120, 122, 119, 121, 120, 123, 117].map((f0) => features(f0, 2));

  it('scores a raised, bright clip far above the speaker and a calm one near zero', () => {
    const baseline = buildSpeakerBaseline(calm)!;
    const shouted = effortZScores(features(260, 0.8), baseline);
    const ordinary = effortZScores(features(121, 2), baseline);

    expect(shouted.f0Median).toBeGreaterThan(3);
    expect(shouted.brightness).toBeGreaterThan(3);
    expect(Math.abs(ordinary.f0Median)).toBeLessThan(1);
    expect(Math.abs(ordinary.brightness)).toBeLessThan(1);
  });

  it('is not pulled up by the shouted clips it is meant to find', () => {
    const withOutliers = buildSpeakerBaseline([...calm, features(300, 0.8), features(320, 0.8)])!;
    expect(semitonesToHz(withOutliers.f0MedianSt.median)).toBeLessThan(130);
  });

  it('needs the calm clips of a speaker who mostly shouts', () => {
    const shouts = [300, 310, 320, 305, 315, 325, 295, 330, 312, 318].map((f0) =>
      features(f0, 0.8),
    );
    const shouted = features(310, 0.8);

    const fromEverything = effortZScores(shouted, buildSpeakerBaseline([...calm, ...shouts])!);
    const fromCalm = effortZScores(shouted, buildSpeakerBaseline(calm)!);
    expect(fromEverything.f0Median).toBeLessThan(1);
    expect(fromCalm.f0Median).toBeGreaterThan(3);
  });

  it('has no baseline without clips', () => {
    expect(buildSpeakerBaseline([])).toBeNull();
  });
});

describe('decideVocalEffort', () => {
  const pushed = { f0Median: 3, brightness: 2.2 };
  const calm = { f0Median: 0.3, brightness: -0.2 };

  it('tags a pushed clip whose line says it is shouted', () => {
    expect(decideVocalEffort({ acoustic: pushed, sourceText: 'Get down!' }).tag).toBe('shouting');
    expect(
      decideVocalEffort({ acoustic: pushed, sourceText: 'Go.', scriptNote: 'Yelling to allies' })
        .tag,
    ).toBe('shouting');
  });

  it('asks less of a cued clip than of an uncued one', () => {
    const somewhatPushed = { f0Median: 2.4, brightness: 1.6 };
    const barelyRaised = { f0Median: 2.4, brightness: 1.3 };
    expect(decideVocalEffort({ acoustic: somewhatPushed, sourceText: 'Weak!' }).tag).toBe(
      'shouting',
    );
    expect(decideVocalEffort({ acoustic: barelyRaised, sourceText: 'Weak!' }).tag).toBeNull();
    expect(decideVocalEffort({ acoustic: somewhatPushed, sourceText: 'Weak.' }).tag).toBeNull();
  });

  it('does not take the text at its word when the clip is calm', () => {
    expect(decideVocalEffort({ acoustic: calm, sourceText: 'Thanks!' }).tag).toBeNull();
    expect(
      decideVocalEffort({ acoustic: calm, scriptNote: 'Shouting over gunfire' }).tag,
    ).toBeNull();
  });

  it('never tags a line it has no clip for', () => {
    const decision = decideVocalEffort({ sourceText: 'Get down!' });
    expect(decision).toEqual({ strength: null, cued: true, tag: null });
  });

  it('calls a pushed clip without a cue loud, and only from a higher strength', () => {
    expect(decideVocalEffort({ acoustic: pushed, sourceText: 'I said no.' }).tag).toBeNull();
    const harder = { f0Median: 3.4, brightness: 2.6 };
    expect(decideVocalEffort({ acoustic: harder, sourceText: 'I said no.' }).tag).toBe('loud');
  });

  it('needs pitch and brightness together', () => {
    const highOnly = { f0Median: 5.7, brightness: 0.1 };
    const brightOnly = { f0Median: 0.2, brightness: 4.9 };
    expect(decideVocalEffort({ acoustic: highOnly, sourceText: 'Hear me?!' }).tag).toBeNull();
    expect(decideVocalEffort({ acoustic: brightOnly, sourceText: 'Shit!' }).tag).toBeNull();
    expect(decideVocalEffort({ acoustic: highOnly }).strength).toBeCloseTo(0.1);
  });
});

describe('a voice that is bright already', () => {
  // Strong: his `!` lines climb in pitch and have no room to get brighter.
  const raised = { f0Median: 3.6, brightness: 0.3 };
  const lift = { f0St: 8.8, brightnessDb: 0.5 };

  it('is shouting on a cued line whose pitch is raised', () => {
    const decision = decideVocalEffort({
      acoustic: raised,
      lift,
      brightnessDb: -4.9,
      sourceText: 'Strong smash!',
    });
    expect(decision).toEqual({ strength: 0.3, cued: true, tag: 'shouting' });
  });

  it('needs the cue, the raised pitch and the brightness of a shout', () => {
    const signals = { acoustic: raised, lift, brightnessDb: -4.9, sourceText: 'Strong smash!' };
    expect(decideVocalEffort({ ...signals, sourceText: 'Strong smash.' }).tag).toBeNull();
    expect(
      decideVocalEffort({ ...signals, acoustic: { f0Median: 1.2, brightness: 0.3 } }).tag,
    ).toBeNull();
    expect(decideVocalEffort({ ...signals, brightnessDb: -7.3 }).tag).toBeNull();
  });

  it('is not shouting when the line is duller than the speaker usually is', () => {
    const duller = { f0St: 8.8, brightnessDb: -0.6 };
    expect(
      decideVocalEffort({
        acoustic: { f0Median: 3.6, brightness: -0.4 },
        lift: duller,
        brightnessDb: -5.2,
        sourceText: 'Strong smash!',
      }).tag,
    ).toBeNull();
  });
});

describe('a clip far above the calm voice', () => {
  // A raider's yell: his calm lines spread wide, so the z-scores stay small.
  const wideBaseline = { f0Median: 2.07, brightness: 1.35 };
  const far = { f0St: 10.9, brightnessDb: 2.2 };

  it('is a shout without a cue and below the shout strength', () => {
    const decision = decideVocalEffort({
      acoustic: wideBaseline,
      lift: far,
      sourceText: "I'm coming in there, and I'm going to skin every last one of you.",
    });
    expect(decision).toEqual({ strength: 1.35, cued: false, tag: 'shouting' });
  });

  it('is a shout for a cued line the strength gate leaves out', () => {
    expect(
      decideVocalEffort({ acoustic: wideBaseline, lift: far, sourceText: 'Get in there!' }).tag,
    ).toBe('shouting');
  });

  it('takes the place of loud for an uncued line pushed that hard', () => {
    const harder = { f0Median: 3.4, brightness: 2.6 };
    expect(decideVocalEffort({ acoustic: harder, lift: far, sourceText: 'I said no.' }).tag).toBe(
      'shouting',
    );
  });

  it('needs the pitch that high and the voice brighter than calm', () => {
    const lower = { f0St: 9.4, brightnessDb: 2.4 };
    const dull = { f0St: 11.8, brightnessDb: 0.2 };
    expect(
      decideVocalEffort({ acoustic: wideBaseline, lift: lower, sourceText: 'Here.' }).tag,
    ).toBe(null);
    expect(
      decideVocalEffort({ acoustic: wideBaseline, lift: dull, sourceText: 'Ya hear me?' }).tag,
    ).toBeNull();
  });

  it('does not outrank a whisper the text states', () => {
    expect(
      decideVocalEffort({ acoustic: wideBaseline, lift: far, sourceText: 'Go. (whispered)' }).tag,
    ).toBe('whisper');
  });
});

describe('a tag the line states in its own text', () => {
  const calm = { f0Median: 0.3, brightness: -0.2 };
  const bright = { f0Median: 2.6, brightness: 3.1 };

  it('is a whisper for "(whispered)", whatever the clip sounds like', () => {
    expect(markedEffortTag('Stay. (whispered)')).toBe('whisper');
    expect(decideVocalEffort({ acoustic: calm, sourceText: 'Stay. (whispered)' }).tag).toBe(
      'whisper',
    );
    // A whispered "Fetch!" is bright and has a `!`: it used to read as a shout.
    expect(decideVocalEffort({ acoustic: bright, sourceText: 'Fetch! (whispered)' })).toEqual({
      strength: 2.6,
      cued: true,
      tag: 'whisper',
    });
  });

  it('is a shout for "(shouting)" and "(shouted)", even from a calm clip', () => {
    expect(markedEffortTag('Attack! (shouting)')).toBe('shouting');
    expect(decideVocalEffort({ acoustic: calm, sourceText: 'Go! (shouted)' }).tag).toBe('shouting');
  });

  it('needs no clip', () => {
    expect(decideVocalEffort({ sourceText: 'Stay. (whispered)' })).toEqual({
      strength: null,
      cued: false,
      tag: 'whisper',
    });
  });

  it('is not read out of the words of a line or out of the actor note', () => {
    expect(markedEffortTag('He whispered something.')).toBeNull();
    expect(
      decideVocalEffort({ acoustic: calm, sourceText: 'Wait.', scriptNote: 'whispering' }).tag,
    ).toBeNull();
  });
});

describe('hasEffortCue', () => {
  it('hears a cue in the text or in the actor note', () => {
    expect(hasEffortCue({ sourceText: 'Everybody up! We got trouble!' })).toBe(true);
    expect(hasEffortCue({ sourceText: 'Hurry.', scriptNote: 'quick shout as you flee' })).toBe(
      true,
    );
    expect(hasEffortCue({ sourceText: 'Nice weather.', scriptNote: 'friendly' })).toBe(false);
  });
});

describe('applyEffortTag', () => {
  it('prefixes the tag and leaves untagged text alone', () => {
    expect(applyEffortTag(' Лягай! ', 'shouting')).toBe('[shouting] Лягай!');
    expect(applyEffortTag('Залишайся.', 'whisper')).toBe('[whisper] Залишайся.');
    expect(applyEffortTag('Привіт.', null)).toBe('Привіт.');
  });
});
