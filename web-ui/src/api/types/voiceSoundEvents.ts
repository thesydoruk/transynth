/** The vocal sounds the editor marks on a line. */
export type VoiceSoundKind = 'laugh' | 'cough' | 'sigh' | 'scream' | 'shout';

/** One sound heard in an original take (audio-intel's sound-event model). */
export type VoiceSoundEvent = {
  kind: VoiceSoundKind;
  /** The AudioSet label the model reported. */
  label: string;
  start: number;
  end: number;
  score: number;
  /** The line's text or actor note already mentions this kind of sound. */
  remarked: boolean;
};

export type VoiceSoundEventsResult = {
  takes: number;
  listened: number;
  failed: number;
  withSounds: number;
  unremarked: number;
  fromOriginal: number;
};

export type VoiceSoundEventsJobStatus = {
  jobId: number;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  done: number;
  total: number;
  error: string | null;
  result?: Partial<VoiceSoundEventsResult> | null;
};
