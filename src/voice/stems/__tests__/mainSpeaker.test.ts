import { describe, expect, it } from '@jest/globals';
import { lineMatchScore, pickMainSpeaker } from '../mainSpeaker';

const speaker = (id: string, text: string, speechSec = 1) => ({
  id,
  file: `speaker_${id}.flac`,
  speechSec,
  text,
});

describe('lineMatchScore', () => {
  it('scores the words a speaker said against the line', () => {
    expect(lineMatchScore('Get down! Now!', 'get down now')).toBeCloseTo(1);
    expect(lineMatchScore('Get down! Now!', 'down')).toBeCloseTo(0.5);
    expect(lineMatchScore('No!', 'waaah')).toBe(0);
    expect(lineMatchScore('', 'anything')).toBe(0);
  });

  it('reads curly and straight apostrophes alike', () => {
    expect(lineMatchScore("Don't move.", 'don’t move')).toBeCloseTo(1);
  });
});

describe('pickMainSpeaker', () => {
  it('takes the only speaker, whatever was heard', () => {
    expect(pickMainSpeaker([speaker('SPEAKER_00', 'know')], 'No!')).toEqual({
      mainSpeaker: 'SPEAKER_00',
      flags: { mainUncertain: false, otherSpeaks: false, noSpeaker: false },
    });
  });

  it('picks the speaker whose words are the line, and keeps a crying baby out of it', () => {
    const choice = pickMainSpeaker(
      [
        speaker('SPEAKER_00', '', 2.5),
        speaker('SPEAKER_01', "It's okay, Shaun, Daddy's here.", 1.8),
      ],
      "It's okay, Shaun. Daddy's here.",
    );
    expect(choice.mainSpeaker).toBe('SPEAKER_01');
    expect(choice.flags).toEqual({ mainUncertain: false, otherSpeaks: false, noSpeaker: false });
  });

  it('flags another speaker who says words of their own', () => {
    const choice = pickMainSpeaker(
      [speaker('SPEAKER_00', 'Get down!'), speaker('SPEAKER_01', 'Incoming!')],
      'Get down!',
    );
    expect(choice.mainSpeaker).toBe('SPEAKER_00');
    expect(choice.flags.otherSpeaks).toBe(true);
    expect(choice.flags.mainUncertain).toBe(false);
  });

  it('falls back to the longer speaker and flags it when nobody matches the line', () => {
    const choice = pickMainSpeaker(
      [speaker('SPEAKER_00', 'mm', 0.4), speaker('SPEAKER_01', 'hah', 1.2)],
      'No!',
    );
    expect(choice.mainSpeaker).toBe('SPEAKER_01');
    expect(choice.flags.mainUncertain).toBe(true);
  });

  it('flags two speakers who match the line about equally well', () => {
    const choice = pickMainSpeaker(
      [speaker('SPEAKER_00', 'stay here'), speaker('SPEAKER_01', 'stay here now')],
      'Stay here now.',
    );
    expect(choice.mainSpeaker).toBe('SPEAKER_01');
    expect(choice.flags.mainUncertain).toBe(true);
  });

  it('reports a file with no speaker at all', () => {
    expect(pickMainSpeaker([], 'No!')).toEqual({
      mainSpeaker: null,
      flags: { mainUncertain: false, otherSpeaks: false, noSpeaker: true },
    });
  });
});
