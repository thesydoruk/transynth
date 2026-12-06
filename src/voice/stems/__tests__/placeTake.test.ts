import { describe, expect, it } from '@jest/globals';
import {
  applyPlacement,
  mainSpeechSpans,
  planPlacement,
  voicedSpans,
  type Span,
} from '../placeTake';

/** Frame levels (10 ms) with these loud stretches at -20 dBFS, silence elsewhere. */
const levelsWith = (totalS: number, loud: Span[]): Float32Array => {
  const out = new Float32Array(Math.round(totalS * 100)).fill(-100);
  for (const span of loud) {
    for (let f = Math.round(span.startS * 100); f < Math.round(span.endS * 100); f++) out[f] = -20;
  }
  return out;
};

describe('voicedSpans', () => {
  it('splits at pauses of at least 150 ms and drops clicks', () => {
    const levels = levelsWith(3, [
      { startS: 0.2, endS: 0.8 },
      { startS: 0.9, endS: 1.1 }, // 100 ms pause: same phrase
      { startS: 1.6, endS: 2.4 },
      { startS: 2.8, endS: 2.82 }, // a click
    ]);
    expect(voicedSpans(levels)).toEqual([
      { startS: 0.2, endS: 1.1 },
      { startS: 1.6, endS: 2.4 },
    ]);
  });
});

describe('mainSpeechSpans', () => {
  it("takes the main speaker's segments and moves their ends to where the voice stops", () => {
    const levels = levelsWith(3, [
      { startS: 0.3, endS: 1.0 },
      { startS: 2.0, endS: 2.6 },
    ]);
    const spans = mainSpeechSpans(
      {
        mainSpeaker: 'A',
        segments: [
          { start: 0.3, end: 0.8, speaker: 'A', text: 'No!' },
          { start: 1.2, end: 1.6, speaker: 'B', text: 'waah' },
          { start: 2.0, end: 2.4, speaker: 'A', text: 'Get down!' },
        ],
      },
      levels,
    );
    expect(spans).toEqual([
      { startS: 0.3, endS: 1 },
      { startS: 2, endS: 2.6 },
    ]);
  });

  it('falls back to the levels without a transcript', () => {
    const levels = levelsWith(2, [{ startS: 0.5, endS: 1.2 }]);
    expect(mainSpeechSpans({ mainSpeaker: 'A', segments: [] }, levels)).toEqual([
      { startS: 0.5, endS: 1.2 },
    ]);
  });
});

describe('planPlacement', () => {
  const original: Span[] = [
    { startS: 0.4, endS: 0.9 },
    { startS: 2.0, endS: 2.6 },
  ];

  it('puts each piece where its phrase started when the counts match', () => {
    const plan = planPlacement(
      original,
      [
        { startS: 0.1, endS: 0.7 },
        { startS: 1.0, endS: 1.5 },
      ],
      1.6,
    );
    expect(plan).toEqual([
      { fromS: 0.07, toS: 0.73, atS: 0.37 },
      { fromS: 0.97, toS: 1.53, atS: 1.97 },
    ]);
  });

  it('never lets a long piece run into the next one', () => {
    const plan = planPlacement(
      original,
      [
        { startS: 0, endS: 1.8 },
        { startS: 2.0, endS: 2.4 },
      ],
      2.5,
    );
    expect(plan[1]!.atS).toBeGreaterThanOrEqual(plan[0]!.atS + (plan[0]!.toS - plan[0]!.fromS));
  });

  it('places the whole take where the speech starts when the counts differ', () => {
    expect(planPlacement(original, [{ startS: 0.2, endS: 1.4 }], 1.5)).toEqual([
      { fromS: 0.17, toS: 1.43, atS: 0.37 },
    ]);
  });

  it('starts at zero without original spans, and does nothing without a voice', () => {
    expect(planPlacement([], [{ startS: 0.2, endS: 1 }], 1.2)[0]!.atS).toBe(0);
    expect(planPlacement(original, [], 1)).toEqual([]);
  });
});

describe('applyPlacement', () => {
  it('copies the pieces onto a timeline at least as long as the original', () => {
    const take = Float32Array.from({ length: 10 }, (_, i) => i + 1);
    const out = applyPlacement(
      take,
      [
        { fromS: 0, toS: 0.2, atS: 0.5 },
        { fromS: 0.5, toS: 0.7, atS: 0.1 },
      ],
      10,
      1,
    );
    expect(Array.from(out)).toEqual([0, 6, 7, 0, 0, 1, 2, 0, 0, 0]);
  });
});
