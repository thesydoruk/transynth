/**
 * Where the translated take goes in the original's time.
 *
 * Nothing here is recognised: the line's text is known, and what matters is
 * when the original speaker talks. The transcript's segments of the main
 * speaker say that, with every end moved to where the voice really stops (as in
 * the video dub, `video/speechTails`); a take without a transcript falls back
 * to the levels of the clean voice. The synthesized take is cut at its own
 * pauses. With as many pieces as the original has phrases, each piece starts
 * where its phrase did, so a shot between two phrases stays between them;
 * otherwise the whole take starts where the original speech starts.
 */
import { extendPhraseEnds } from '../../video/speechTails';
import type { VoiceStemsManifest } from './manifest';
import { FRAME_S } from './stemAudio';

export type Span = { startS: number; endS: number };
export type Placement = { fromS: number; toS: number; atS: number };

/** A frame this far below the loudest one is a pause. */
const DROP_DB = 30;
/** Below this a frame is a pause however soft the voice (dBFS). */
const FLOOR_DB = -60;
/** Quiet this long splits two phrases. */
export const PAUSE_S = 0.15;
/** Shorter bursts are clicks, not speech. */
const MIN_SPAN_S = 0.05;
/** Kept around a piece of the take so its edges are not cut. */
const PIECE_PAD_S = 0.03;
/** Two placed pieces never touch closer than this. */
const MIN_GAP_S = 0.05;

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Voiced stretches of a track, from its frame levels. */
export const voicedSpans = (levels: Float32Array): Span[] => {
  let peak = -Infinity;
  for (const level of levels) peak = Math.max(peak, level);
  const floor = Math.max(peak - DROP_DB, FLOOR_DB);
  const spans: Span[] = [];
  let start = -1;
  let lastLoud = -1;
  for (let f = 0; f <= levels.length; f++) {
    const loud = f < levels.length && levels[f]! > floor;
    if (loud) {
      if (start < 0) start = f;
      else if ((f - lastLoud - 1) * FRAME_S >= PAUSE_S) {
        spans.push({ startS: start * FRAME_S, endS: (lastLoud + 1) * FRAME_S });
        start = f;
      }
      lastLoud = f;
    }
  }
  if (start >= 0) spans.push({ startS: start * FRAME_S, endS: (lastLoud + 1) * FRAME_S });
  return spans
    .filter((span) => span.endS - span.startS >= MIN_SPAN_S)
    .map((span) => ({ startS: round3(span.startS), endS: round3(span.endS) }));
};

/** Segments closer than a pause are one phrase. */
const mergeSpans = (spans: Span[]): Span[] => {
  const out: Span[] = [];
  for (const span of [...spans].sort((a, b) => a.startS - b.startS)) {
    const last = out[out.length - 1];
    if (last && span.startS - last.endS < PAUSE_S) last.endS = Math.max(last.endS, span.endS);
    else out.push({ ...span });
  }
  return out;
};

/** When the line's speaker talks in the original. */
export const mainSpeechSpans = (
  stems: Pick<VoiceStemsManifest, 'segments' | 'mainSpeaker'>,
  mainLevels: Float32Array,
): Span[] => {
  const own = stems.segments
    .filter((segment) => stems.mainSpeaker === null || segment.speaker === stems.mainSpeaker)
    .map((segment) => ({ startS: segment.start, endS: segment.end }));
  if (own.length === 0) return voicedSpans(mainLevels);
  return mergeSpans(extendPhraseEnds(mergeSpans(own), mainLevels));
};

export const planPlacement = (
  originalSpans: readonly Span[],
  takePieces: readonly Span[],
  takeLengthS: number,
): Placement[] => {
  if (takePieces.length === 0) return [];
  const pad = (piece: Span): Pick<Placement, 'fromS' | 'toS'> => ({
    fromS: round3(Math.max(0, piece.startS - PIECE_PAD_S)),
    toS: round3(Math.min(takeLengthS, piece.endS + PIECE_PAD_S)),
  });
  const firstStart = originalSpans[0]?.startS ?? 0;
  if (takePieces.length > 1 && takePieces.length === originalSpans.length) {
    const out: Placement[] = [];
    let prevEnd = -Infinity;
    takePieces.forEach((piece, i) => {
      const cut = pad(piece);
      const voiceAt = Math.max(originalSpans[i]!.startS, prevEnd + MIN_GAP_S);
      const atS = round3(Math.max(0, voiceAt - (piece.startS - cut.fromS)));
      out.push({ ...cut, atS });
      prevEnd = atS + (cut.toS - cut.fromS);
    });
    return out;
  }
  const whole = pad({ startS: takePieces[0]!.startS, endS: takePieces.at(-1)!.endS });
  const lead = takePieces[0]!.startS - whole.fromS;
  return [{ ...whole, atS: round3(Math.max(0, firstStart - lead)) }];
};

/** The take laid out on the original's timeline: at least `minLengthS` long. */
export const applyPlacement = (
  take: Float32Array,
  plan: readonly Placement[],
  rate: number,
  minLengthS: number,
): Float32Array => {
  const endS = plan.reduce((end, p) => Math.max(end, p.atS + (p.toS - p.fromS)), minLengthS);
  const out = new Float32Array(Math.ceil(endS * rate));
  for (const p of plan) {
    const from = Math.round(p.fromS * rate);
    const to = Math.min(take.length, Math.round(p.toS * rate));
    const at = Math.round(p.atS * rate);
    for (let i = from; i < to && at + i - from < out.length; i++) {
      out[at + i - from] = (out[at + i - from] ?? 0) + (take[i] ?? 0);
    }
  }
  return out;
};
