/** A take a stage player can stream: the separation of the original, or a step of the dub. */
export type VoiceStage = 'main' | 'speaker' | 'background' | 'fish' | 'effect' | 'placed' | 'final';

export type VoiceStemsFlags = {
  /** The transcript did not single out the line's speaker. */
  mainUncertain: boolean;
  /** Another voice in the file says words of its own. */
  otherSpeaks: boolean;
  /** Nobody speaks in the file. */
  noSpeaker: boolean;
};

/** `GET /api/mods/:id/voice/stages/:lineKey/:variant`: what exists for one take. */
export type VoiceTakeStages = {
  separated: boolean;
  speakers: { id: string; main: boolean; text: string; speechSec: number }[];
  mainSpeaker: string | null;
  hasBackground: boolean;
  flags: VoiceStemsFlags | null;
  takeStages: ('fish' | 'effect' | 'placed' | 'final')[];
  mix: { version: string; gain: number } | null;
};

/** After the separation: convert into the designed voice, synthesize, or both. */
export type VoiceSeparateThen = 'generate' | 'convert' | 'convert-generate';

export type VoiceSeparateResult = {
  files: number;
  separated: number;
  alreadySeparated: number;
  failed: number;
  mainUncertain: number;
  otherSpeaks: number;
  cancelled?: boolean;
};

export type VoiceSeparateJobStatus = {
  jobId: number;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  done: number;
  total: number;
  error: string | null;
  result?: Partial<VoiceSeparateResult> | null;
};
