/** A job's state on the game page's Jobs tab (`GET /api/games/:gameId/jobs`). */
export type GameJobStatus =
  | 'queued'
  | 'running'
  | 'stopping'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type GameJob = {
  jobId: number;
  /** Worker job kind (`voice-generate`, `llm-translate`, …). */
  kind: string;
  modId: number | null;
  modName: string | null;
  speakerKey: string | null;
  status: GameJobStatus;
  /** The worker died under it (a deploy, a crash) while its record said running. */
  interrupted: boolean;
  done: number;
  total: number;
  error: string | null;
  /** Epoch ms; null for a job known only from its last record. */
  queuedAt: number | null;
  startedAt: number | null;
  finishedAt: number | null;
};
