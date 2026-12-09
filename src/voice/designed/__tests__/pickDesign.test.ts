import { describe, expect, it } from '@jest/globals';
import { voiceConversionVersion } from '../convertedClips';
import {
  actorSimilarityLimit,
  DESIGN_PICK_RULES,
  describesChild,
  judgeDesignSamples,
  mergeVoiceProfiles,
  pickDesign,
  summarizeDesignVerdicts,
  voiceSimilarity,
  type VoiceProfile,
} from '../pickDesign';

/** A unit vector in the plane at this angle: the cosine of two is the cosine of the angle between. */
const at = (degrees: number, pitchSt: number | null = 12): VoiceProfile => {
  const rad = (degrees * Math.PI) / 180;
  return { embedding: [Math.cos(rad), Math.sin(rad)], pitchSt };
};

const actor = at(0, 12);
const candidate = (value: string, degrees: number, pitchSt: number | null) => ({
  value,
  ...at(degrees, pitchSt),
});

describe('voiceSimilarity', () => {
  it('is the cosine, and not a number for vectors that cannot be compared', () => {
    expect(voiceSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
    expect(voiceSimilarity([2, 0], [5, 0])).toBeCloseTo(1);
    expect(voiceSimilarity([1, 0], [1, 0, 0])).toBeNaN();
    expect(voiceSimilarity([], [])).toBeNaN();
  });
});

describe('mergeVoiceProfiles', () => {
  it('takes the mean embedding and the median pitch of the clips that have one', () => {
    const merged = mergeVoiceProfiles([
      { embedding: [1, 0], pitchSt: 10 },
      { embedding: [0, 1], pitchSt: 30 },
      { embedding: [1, 1], pitchSt: null },
      { embedding: [], pitchSt: 99 },
    ]);
    expect(merged?.embedding[0]).toBeCloseTo(2 / 3);
    expect(merged?.pitchSt).toBe(20);
    expect(mergeVoiceProfiles([])).toBeNull();
  });
});

describe('pickDesign', () => {
  it('rejects a sound-alike, a voice at the actor’s pitch and one outside the range of the sex', () => {
    // 60° is a similarity of 0.5; 80° is 0.17.
    expect(pickDesign([candidate('alike', 60, 16)], actor, { sex: 'male' })).toBeNull();
    expect(pickDesign([candidate('same pitch', 80, 13)], actor, { sex: 'male' })).toBeNull();
    expect(pickDesign([candidate('too high', 80, 22)], actor, { sex: 'male' })).toBeNull();
    expect(pickDesign([candidate('no pitch', 80, null)], actor, { sex: 'male' })).toBeNull();
    expect(pickDesign([candidate('fine', 80, 16)], actor, { sex: 'male' })).toMatchObject({
      value: 'fine',
      pitchGapSt: 4,
      nearestTaken: null,
    });
    // Without a known sex only the distance from the actor counts.
    expect(pickDesign([candidate('high', 80, 22)], actor, { sex: null })?.value).toBe('high');
  });

  it('prefers the voice least like those already taken, then the larger pitch gap', () => {
    const taken = [at(100)];
    const near = candidate('near a taken voice', 95, 18);
    const far = candidate('far from it', 170, 15);
    expect(pickDesign([near, far], actor, { sex: 'male', taken })?.value).toBe('far from it');

    const low = candidate('small gap', 90, 15);
    const high = candidate('large gap', 90, 18);
    expect(pickDesign([low, high], actor, { sex: 'male', taken })?.value).toBe('large gap');
    expect(pickDesign([low, high], actor, { sex: 'male' })?.value).toBe('large gap');
  });

  it('judges a child by the child window, whatever the sex', () => {
    const girl = candidate('girl', 80, 35);
    expect(pickDesign([girl], actor, { sex: 'female' })).toBeNull();
    expect(pickDesign([girl], actor, { sex: 'female', child: true })?.value).toBe('girl');
    expect(pickDesign([girl], actor, { sex: 'male', child: true })?.value).toBe('girl');
    expect(pickDesign([candidate('man', 80, 16)], actor, { sex: 'male', child: true })).toBeNull();
  });

  it('follows the rules it is given', () => {
    const rules = {
      maxActorSimilarity: 0.6,
      childMaxActorSimilarity: 0.6,
      minPitchGapSt: 0,
      pitchWindowSt: { male: [0, 40], female: [0, 40] } as const,
      childPitchWindowSt: [0, 40] as const,
    };
    expect(pickDesign([candidate('alike', 60, 12)], actor, { sex: 'male', rules })?.value).toBe(
      'alike',
    );
  });
});

describe('describesChild', () => {
  it('reads the age the description opens with', () => {
    expect(describesChild('Female, 10 years old, treble range, bright')).toBe(true);
    expect(describesChild('Male, 13 years old, treble range')).toBe(true);
    expect(describesChild('Male, 14 years old, tenor range')).toBe(false);
    expect(describesChild('Female, 32 years old, alto range')).toBe(false);
    expect(describesChild('A spunky girl of about ten')).toBe(false);
  });
});

describe('voiceConversionVersion', () => {
  it('changes with the settings and is a full hash', () => {
    expect(voiceConversionVersion()).toMatch(/^[0-9a-f]{64}$/);
    expect(voiceConversionVersion({ steps: 30 })).toBe(voiceConversionVersion());
    expect(voiceConversionVersion({ steps: 10 })).not.toBe(voiceConversionVersion());
  });
});

describe('judgeDesignSamples', () => {
  it('names the first rule each sample broke, in the order pickDesign checks them', () => {
    const { window, samples } = judgeDesignSamples(
      [
        at(10, 30), // cos 0.98: too like the actor
        at(80, null), // pitch not measured
        at(80, 13), // 1 st from the actor
        at(80, 25), // above the male window
        at(80, 16), // eligible
      ],
      actor,
      { sex: 'male' },
    );
    expect(window).toEqual([7, 19]);
    expect(samples.map((s) => s.rejected)).toEqual([
      'actor-similar',
      'no-pitch',
      'pitch-close',
      'pitch-window',
      null,
    ]);
    expect(samples[0].actorSimilarity).toBeCloseTo(Math.cos((10 * Math.PI) / 180));
  });

  it('agrees with pickDesign on which samples are eligible', () => {
    const candidates = [candidate('a', 10, 16), candidate('b', 80, 13), candidate('c', 80, 16)];
    const { samples } = judgeDesignSamples(candidates, actor, { sex: 'male' });
    const eligible = candidates.filter((_, i) => samples[i].rejected == null).map((c) => c.value);
    expect(eligible).toEqual(['c']);
    expect(pickDesign(candidates, actor, { sex: 'male' })?.value).toBe('c');
  });

  it('judges a child by the child window, whatever the sex', () => {
    const { window, samples } = judgeDesignSamples([at(80, 35)], at(0, 28), {
      sex: 'female',
      child: true,
    });
    expect(window).toEqual([24, 40]);
    expect(samples[0].rejected).toBeNull();
  });
});

describe('summarizeDesignVerdicts', () => {
  it('counts the rejections and spans the measurements', () => {
    const { window, samples } = judgeDesignSamples([at(10, 30), at(80, 25), at(80, 16)], actor, {
      sex: 'male',
    });
    expect(summarizeDesignVerdicts(samples, actor, window)).toBe(
      'actor pitch 12.0 st, window 7–19 st; samples: actor-similar 1, pitch-window 1, eligible 1; ' +
        'actor similarity 0.17–0.98, pitch 16.0–30.0 st',
    );
  });

  it('says what it does not know', () => {
    expect(summarizeDesignVerdicts([], at(0, null), null)).toBe(
      'actor pitch unknown, window none; samples: ; actor similarity none, pitch none st',
    );
  });
});

describe('the child similarity limit', () => {
  // cos 58° ≈ 0.53, cos 62° ≈ 0.47: between the adult limit (0.25) and the child one (0.50).
  const child = at(0, 28);
  it('lets a child sample a little like its actor through, and still stops a close one', () => {
    const near = candidate('near', 62, 34);
    const tooNear = candidate('too-near', 58, 34);
    expect(pickDesign([near], child, { sex: 'female', child: true })?.value).toBe('near');
    expect(pickDesign([tooNear], child, { sex: 'female', child: true })).toBeNull();
  });

  it('keeps the adult limit for everyone else', () => {
    expect(pickDesign([candidate('near', 68, 25)], at(0, 22), { sex: 'female' })).toBeNull();
    expect(actorSimilarityLimit(DESIGN_PICK_RULES)).toBe(0.25);
    expect(actorSimilarityLimit(DESIGN_PICK_RULES, true)).toBe(0.5);
  });

  it('judges the samples by the same limit', () => {
    const { samples } = judgeDesignSamples([at(68, 34)], child, { sex: 'female', child: true });
    expect(samples[0].rejected).toBeNull();
  });
});
