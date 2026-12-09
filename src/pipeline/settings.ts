/** Defaults and clamps for the pipeline's dependency-wait project setting. */

export const DEFAULT_HEALTH_CHECK_INTERVAL_SEC = 10;

const MIN_HEALTH_CHECK_INTERVAL_SEC = 1;
const MAX_HEALTH_CHECK_INTERVAL_SEC = 120;

const clampInt = (value: number, min: number, max: number, fallback: number): number => {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
};

/** Pause between failed health probes (1–120s). */
export const clampHealthCheckIntervalSec = (value: number): number =>
  clampInt(
    value,
    MIN_HEALTH_CHECK_INTERVAL_SEC,
    MAX_HEALTH_CHECK_INTERVAL_SEC,
    DEFAULT_HEALTH_CHECK_INTERVAL_SEC,
  );
