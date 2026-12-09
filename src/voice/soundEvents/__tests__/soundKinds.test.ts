import { describe, expect, it } from '@jest/globals';
import { remarkMentions, soundEventsOfSegments, soundKindOfLabel } from '../soundKinds';

const sound = (label: string, start: number, end: number, score = 0.5) => ({
  kind: 'sound',
  label,
  start,
  end,
  score,
  index: 0,
});

describe('soundKindOfLabel', () => {
  it('groups AudioSet labels into the kinds the editor shows', () => {
    expect(soundKindOfLabel('Chuckle, chortle')).toBe('laugh');
    expect(soundKindOfLabel('Throat clearing')).toBe('cough');
    expect(soundKindOfLabel('Yell')).toBe('shout');
    expect(soundKindOfLabel('Screaming')).toBe('scream');
    expect(soundKindOfLabel('Gunshot, gunfire')).toBeNull();
  });
});

describe('remarkMentions', () => {
  it('finds the sound in the line or its actor note, in English and Ukrainian', () => {
    expect(remarkMentions('laugh', ['Ha-ha! Got you.'])).toBe(true);
    expect(remarkMentions('laugh', [null, 'chuckling'])).toBe(true);
    expect(remarkMentions('sigh', ['(зітхає) Ну гаразд.'])).toBe(true);
    expect(remarkMentions('cough', ['Get out of here.', 'angry'])).toBe(false);
    expect(remarkMentions('laugh', ['Have a hearth.'])).toBe(false);
  });
});

describe('soundEventsOfSegments', () => {
  it('keeps vocal sounds only, joins overlapping ones of a kind, marks remarked ones', () => {
    const events = soundEventsOfSegments(
      [
        { kind: 'speech', start: 0, end: 2, text: 'Ha! You wish.' },
        sound('Laughter', 0.1, 0.6, 0.4),
        sound('Giggle', 0.5, 0.9, 0.8),
        sound('Gunshot, gunfire', 1, 1.2),
        sound('Cough', 1.5, 1.8),
      ],
      ['Ha! You wish.', 'laughing'],
    );
    expect(events).toEqual([
      { kind: 'laugh', label: 'Giggle', start: 0.1, end: 0.9, score: 0.8, remarked: true },
      { kind: 'cough', label: 'Cough', start: 1.5, end: 1.8, score: 0.5, remarked: false },
    ]);
  });

  it('reads nothing from a body without segments', () => {
    expect(soundEventsOfSegments(undefined, [])).toEqual([]);
  });
});
