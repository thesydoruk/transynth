/** A voice nobody owns (designed) or one a person brought (uploaded), kept per game. */
export type DesignedVoice = {
  id: number;
  origin: 'designed' | 'uploaded';
  label: string | null;
  /** The description the voice was made from; null for an uploaded one. */
  instruct: string | null;
  durationSec: number | null;
  /** Median pitch in semitones above 55 Hz; null when the voice was not measured. */
  pitchSt: number | null;
  createdAt: string;
};

export type DesignedVoiceAssignment = {
  designId: number;
  /** How close the voice is to the original actor (0–1); null when not measured. */
  actorSimilarity: number | null;
  /** Effect put over every finished take of the speaker (one of `effects`); null for none. */
  effect: string | null;
  assignedAt: string;
};

export type DesignedVoiceJobKind = 'voice-design' | 'voice-convert';

export type DesignedVoiceRunningJob = {
  jobId: number;
  kind: DesignedVoiceJobKind;
  done: number;
  total: number;
  /** The speaker the job is about; null for a conversion of the whole mod. */
  speakerKey: string | null;
};

/** What the voice tab reads for a mod: `supported: false` for a game without designed voices. */
export type DesignedVoicesState =
  | { supported: false }
  | {
      supported: true;
      /** Whether the game's dub uses the designed voices (Settings → Voice). */
      switchedOn: boolean;
      designs: DesignedVoice[];
      /** Effects a speaker's takes can get, e.g. `creature`. */
      effects: string[];
      /** By lower-cased speaker key. */
      assignments: Record<string, DesignedVoiceAssignment>;
      jobs: DesignedVoiceRunningJob[];
    };

export type DesignedVoiceSex = 'male' | 'female';

export type DesignedVoiceConvertResult = {
  takes: number;
  converted: number;
  alreadyConverted: number;
  failed: number;
  speakersWithoutVoice: string[];
  takesWithoutVoice: number;
  cancelled: boolean;
  warnings: string[];
};

/** Status of a `voice-design` or `voice-convert` job. */
export type DesignedVoiceJobStatus = {
  jobId: number;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  done: number;
  total: number;
  error: string | null;
  speakerKey?: string | null;
  /** Conversion: what was made. Design: the pick (not read by the browser). */
  result?: Partial<DesignedVoiceConvertResult> | null;
  /** Conversion with synthesis after it: the `voice-generate` job it queued. */
  generateJobId?: number;
};
