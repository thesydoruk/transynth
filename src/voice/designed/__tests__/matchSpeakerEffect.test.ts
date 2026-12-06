import { describe, expect, it } from '@jest/globals';
import { readMatchResult } from '../matchEffectClient';
import { MATCH_PAIRS, pickMatchPairs } from '../matchSpeakerEffect';

describe('effect matching', () => {
  it('sends the longest distinct lines inside the length window', () => {
    const clip = (sourceSha1: string, durationSec: number | null) => ({ sourceSha1, durationSec });
    const picked = pickMatchPairs([
      clip('short', 0.8),
      clip('a', 4),
      clip('long', 45),
      clip('b', 12),
      clip('b', 12),
      clip('unknown', null),
      clip('c', 7),
    ]);
    expect(picked.map((p) => p.sourceSha1)).toEqual(['b', 'c', 'a']);
    const many = Array.from({ length: 20 }, (_, i) => clip(String(i), 2 + i / 2));
    expect(pickMatchPairs(many)).toHaveLength(MATCH_PAIRS);
    expect(pickMatchPairs(many)[0]!.sourceSha1).toBe('19');
  });

  it('reads the service result and refuses one without a chain', () => {
    const result = readMatchResult({
      chain: [{ type: 'band', low_hz: 2462.8, high_hz: 4320.9, order: 1 }],
      blocks: { band: 0.997 },
      distance: { before: 0.7607, after: 0.197 },
      model: 'afx-rep-6582cb5',
      fitter: 'cma-sparse-1',
      options: { iterations: 40 },
      seconds: 272,
    });
    expect(result.chain[0]!.type).toBe('band');
    expect(result.distanceBefore).toBeCloseTo(0.7607);
    expect(result.distanceAfter).toBeCloseTo(0.197);
    expect(result.fitter).toBe('cma-sparse-1');
    expect(readMatchResult({ chain: [] }).chain).toEqual([]);
    expect(() => readMatchResult({})).toThrow('no chain');
    expect(() => readMatchResult({ chain: [{ low_hz: 1 }] })).toThrow('no chain');
  });
});
