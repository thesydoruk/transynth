import { describe, expect, it } from '@jest/globals';
import { voiceConversionVersion } from '../convertedClips';
import {
  describesChild,
  mergeVoiceProfiles,
  pickDesign,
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
