/**
 * Which of several voice samples a speaker gets.
 *
 * A designed voice must not be a sound-alike of the original actor, and two
 * speakers of one game should not end up with one voice. So a sample is
 * eligible when it is far enough from the actor (speaker similarity and pitch)
 * and its pitch stays in the range the speaker's sex is heard in; among the
 * eligible ones the winner is the one least like the voices already taken.
 *
 * The numbers are the rules of the 2026-12-02 pilot (five Fallout 4 voices,
 * judged by ear). Pitch is in semitones above 55 Hz. A child's voice has its
 * own window: the model makes children far higher than an adult of either sex
 * (31–37 st for a girl of ten, 2026-12-09), so the sex windows would reject them all.
 */

export type VoiceSex = 'male' | 'female';

export type DesignPickRules = {
  /** Highest allowed speaker similarity (cosine) to the original actor. */
  maxActorSimilarity: number;
  /** Smallest allowed distance from the actor's median pitch, semitones. */
  minPitchGapSt: number;
  /** Pitch a voice of each sex must stay in: outside it the voice reads as the other sex. */
  pitchWindowSt: Record<VoiceSex, readonly [number, number]>;
  /** Pitch a child's voice must stay in, whatever the sex. */
  childPitchWindowSt: readonly [number, number];
};

export const DESIGN_PICK_RULES: DesignPickRules = {
  maxActorSimilarity: 0.25,
  minPitchGapSt: 2,
  pitchWindowSt: { male: [7, 19], female: [20, 31] },
  childPitchWindowSt: [24, 40],
};

/** Ages up to this are children: the prompt format's treble range. */
export const CHILD_MAX_AGE = 13;

/**
 * Whether a description is of a child, read from the age it opens with
 * ("Female, 10 years old, treble range, …"). A description without one is not.
 */
export const describesChild = (instruct: string): boolean => {
  const age = /^\s*(?:male|female)\s*,\s*(\d{1,3})\s+years?\s+old(?![a-z])/i.exec(instruct)?.[1];
  return age != null && Number(age) <= CHILD_MAX_AGE;
};

export type VoiceProfile = { embedding: readonly number[]; pitchSt: number | null };

export type DesignCandidate<T> = VoiceProfile & { value: T };

export type DesignPick<T> = {
  value: T;
  actorSimilarity: number;
  pitchGapSt: number | null;
  /** Largest similarity to a voice already taken; null when none is. */
  nearestTaken: number | null;
};

/** Cosine similarity; embeddings from the service are unit length already. */
export const voiceSimilarity = (a: readonly number[], b: readonly number[]): number => {
  if (a.length !== b.length || a.length === 0) return Number.NaN;
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa > 0 && bb > 0 ? dot / Math.sqrt(aa * bb) : Number.NaN;
};

/** One profile for several clips of a speaker: the mean embedding, the median pitch. */
export const mergeVoiceProfiles = (clips: readonly VoiceProfile[]): VoiceProfile | null => {
  const usable = clips.filter((clip) => clip.embedding.length > 0);
  if (usable.length === 0) return null;
  const embedding = usable[0].embedding.map(
    (_, i) => usable.reduce((sum, clip) => sum + clip.embedding[i], 0) / usable.length,
  );
  const pitches = usable
    .map((clip) => clip.pitchSt)
    .filter((p): p is number => p != null)
    .sort((x, y) => x - y);
  const mid = Math.floor(pitches.length / 2);
  const pitchSt =
    pitches.length === 0
      ? null
      : pitches.length % 2 === 1
        ? pitches[mid]
        : (pitches[mid - 1] + pitches[mid]) / 2;
  return { embedding, pitchSt };
};

/**
 * The eligible candidate least like the voices already taken; ties go to the
 * one further from the actor's pitch. `null` when no candidate passes the
 * rules: the caller asks for more samples rather than lowering the bar.
 */
export const pickDesign = <T>(
  candidates: readonly DesignCandidate<T>[],
  actor: VoiceProfile,
  options: {
    sex: VoiceSex | null;
    /** A child's voice: judged by the child window instead of the sex one. */
    child?: boolean;
    /** Voices other speakers of the same sex already have. */
    taken?: readonly VoiceProfile[];
    rules?: DesignPickRules;
  },
): DesignPick<T> | null => {
  const rules = options.rules ?? DESIGN_PICK_RULES;
  const window = options.child
    ? rules.childPitchWindowSt
    : options.sex
      ? rules.pitchWindowSt[options.sex]
      : null;
  let best: DesignPick<T> | null = null;
  for (const candidate of candidates) {
    const actorSimilarity = voiceSimilarity(candidate.embedding, actor.embedding);
    if (!(actorSimilarity <= rules.maxActorSimilarity)) continue;
    const pitchGapSt =
      candidate.pitchSt != null && actor.pitchSt != null
        ? Math.abs(candidate.pitchSt - actor.pitchSt)
        : null;
    // A voice whose pitch could not be measured cannot be shown to differ.
    if (candidate.pitchSt == null) continue;
    if (pitchGapSt != null && pitchGapSt < rules.minPitchGapSt) continue;
    if (window && (candidate.pitchSt < window[0] || candidate.pitchSt > window[1])) continue;
    const similarities = (options.taken ?? [])
      .map((voice) => voiceSimilarity(candidate.embedding, voice.embedding))
      .filter(Number.isFinite);
    const nearestTaken = similarities.length > 0 ? Math.max(...similarities) : null;
    const pick = { value: candidate.value, actorSimilarity, pitchGapSt, nearestTaken };
    if (!best || isBetter(pick, best)) best = pick;
  }
  return best;
};

const isBetter = <T>(a: DesignPick<T>, b: DesignPick<T>): boolean => {
  // Compared at two decimals, as the pilot did: finer differences are not audible.
  const near = (pick: DesignPick<T>): number => Math.round((pick.nearestTaken ?? -1) * 100);
  if (near(a) !== near(b)) return near(a) < near(b);
  return (a.pitchGapSt ?? 0) > (b.pitchGapSt ?? 0);
};
