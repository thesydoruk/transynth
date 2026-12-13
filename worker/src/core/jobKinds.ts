/**
 * What every job kind needs, and therefore where it runs.
 *
 * A queue is a resource class, not a feature: jobs that drive one GPU service share one
 * serial queue so the service sees one job at a time (its own pool parallelises inside
 * the job), while CPU-only work (imports, TM, exports) fans out on the `cpu` queue.
 * `needs` lists the service kinds a job calls, which is what the health wait checks
 * and what a scheduler will use to decide which service to bring up next.
 *
 * `WORKER_QUEUES` picks the queues one worker process serves (default: all), so a
 * second worker next to a GPU host can take only `tts`, or only `asr,separate`.
 */
import type { ServiceKind } from '../../../src/services/kinds';
import { JOB_KINDS, type JobKind } from '../types';

export const JOB_QUEUE_IDS = [
  'cpu',
  'llm',
  'tts',
  'asr',
  'separate',
  'vc',
  'design',
  'fit',
] as const;
export type JobQueueId = (typeof JOB_QUEUE_IDS)[number];

/** BullMQ queue names; the first three predate the resource split and keep their names. */
export const QUEUE_NAME_BY_ID: Record<JobQueueId, string> = {
  cpu: 'transynth-jobs',
  llm: 'transynth-llm',
  tts: 'transynth-voice',
  asr: 'transynth-asr',
  separate: 'transynth-separate',
  vc: 'transynth-vc',
  design: 'transynth-voice-design',
  fit: 'transynth-voice-fit',
};

export type JobKindSpec = {
  queue: JobQueueId;
  needs: readonly ServiceKind[];
};

export const JOB_KIND_SPECS: Record<JobKind, JobKindSpec> = {
  'llm-translate': { queue: 'llm', needs: ['llm', 'embed'] },
  'llm-verify': { queue: 'llm', needs: ['llm', 'embed'] },
  'skip-detect': { queue: 'llm', needs: ['llm'] },
  'gender-detect': { queue: 'llm', needs: ['llm'] },
  'batch-translate': { queue: 'llm', needs: ['llm', 'embed'] },
  // audio-intel (Disco spoken spans) and bethesda-tools (LIP/xWMA) are per-game extras a
  // voice job may call; they wait on their own health when used, not as declared demand.
  'voice-generate': { queue: 'tts', needs: ['tts'] },
  // Decodes original takes with ffmpeg and has voice-fx measure them: CPU work, and
  // `voice-fx` is an extra it waits for itself (the fleet keeps it up), not demand.
  'voice-effort': { queue: 'cpu', needs: [] },
  // Every take through audio-intel's sound-event model (Whisper runs along): its queue.
  'voice-sound-events': { queue: 'asr', needs: ['asr'] },
  // Designed voices. Each has a queue of its own, so the fleet sees demand for exactly the
  // service the waiting job calls: neither fits on the card beside Fish Speech, and a
  // queue shared with `voice-generate` would want both at once and get neither.
  'voice-convert': { queue: 'vc', needs: ['vc'] },
  // Original takes through audio-intel's batch lane (separation + transcription), one
  // file per request: the clean voice every synthesis path clones from.
  'voice-separate': { queue: 'separate', needs: ['separate', 'asr'] },
  'voice-design': { queue: 'design', needs: ['voice-design'] },
  // The fit runs on the card and has no room there beside Fish Speech, so it is a service
  // of its own (`voice-fit`, the matching half of voice-fx) with its own queue: the fleet
  // sees the waiting fits apart from the voice jobs and lets the two take turns.
  'voice-match-effect': { queue: 'fit', needs: ['voice-fit'] },
  'tm-apply': { queue: 'cpu', needs: [] },
  'apply-imported': { queue: 'cpu', needs: [] },
  'mod-import': { queue: 'cpu', needs: [] },
  'langpack-export': { queue: 'cpu', needs: [] },
  'vortex-sync': { queue: 'cpu', needs: [] },
  // One cutscene at a time through audio-intel's batch lane (separation + transcription).
  'video-separate': { queue: 'separate', needs: ['separate', 'asr'] },
  'video-dub': { queue: 'tts', needs: ['tts'] },
  // BinkMix in bethesda-tools: CPU work, and `tools` is an extra it waits for itself (as
  // voice jobs do), not demand — the whole cpu queue would otherwise count towards it.
  'video-pack': { queue: 'cpu', needs: [] },
  // The browser preview of a cutscene: BinkConv + H.264 in bethesda-tools, like a pack.
  'video-preview': { queue: 'cpu', needs: [] },
};

const jobKindSpec = (kind: JobKind): JobKindSpec => {
  const spec = JOB_KIND_SPECS[kind];
  if (!spec) throw new Error(`No job spec registered for kind "${kind}"`);
  return spec;
};

export const queueIdForKind = (kind: JobKind): JobQueueId => jobKindSpec(kind).queue;

/** Kinds on one queue (for recovery and the dashboard). */
export const kindsOnQueue = (queue: JobQueueId): JobKind[] =>
  JOB_KINDS.filter((kind) => JOB_KIND_SPECS[kind].queue === queue);

/** Default BullMQ concurrency per queue; `cpu` takes `JOB_CONCURRENCY`, GPU queues run one job. */
export const queueConcurrency = (
  queue: JobQueueId,
  env: NodeJS.ProcessEnv = process.env,
  cpuDefault = 8,
): number => {
  const override = Number.parseInt(env[`JOB_CONCURRENCY_${queue.toUpperCase()}`] ?? '', 10);
  if (Number.isFinite(override) && override >= 1) return Math.min(override, 32);
  return queue === 'cpu' ? cpuDefault : 1;
};

/** Queues this process serves: `WORKER_QUEUES=llm,tts` (unknown ids are ignored, empty = all). */
export const servedQueueIds = (env: NodeJS.ProcessEnv = process.env): JobQueueId[] => {
  const raw = (env.WORKER_QUEUES ?? '').trim();
  if (!raw || raw === '*' || raw.toLowerCase() === 'all') return [...JOB_QUEUE_IDS];
  const wanted = raw
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const served = JOB_QUEUE_IDS.filter((id) => wanted.includes(id));
  return served.length > 0 ? served : [...JOB_QUEUE_IDS];
};
