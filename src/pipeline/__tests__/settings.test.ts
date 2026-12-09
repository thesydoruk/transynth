import { describe, expect, it } from '@jest/globals';
import { clampHealthCheckIntervalSec, DEFAULT_HEALTH_CHECK_INTERVAL_SEC } from '../settings';

describe('pipeline settings clamps', () => {
  it('clamps health interval to 1–120 seconds', () => {
    expect(clampHealthCheckIntervalSec(10)).toBe(10);
    expect(clampHealthCheckIntervalSec(0)).toBe(1);
    expect(clampHealthCheckIntervalSec(200)).toBe(120);
    expect(clampHealthCheckIntervalSec(Number.NaN)).toBe(DEFAULT_HEALTH_CHECK_INTERVAL_SEC);
  });
});
