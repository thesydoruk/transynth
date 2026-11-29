/**
 * What the controller publishes after every tick: the state of each service, each GPU,
 * and the last actions. The web UI and the fleet API read this shape.
 */
import type { FleetService } from './inventory';
import type { ReleaseView } from './release';
import type { Demand, FleetAction, ServiceState } from './scheduler';

export type FleetServiceView = ServiceState & {
  kinds: FleetService['kinds'];
  host: string;
  gpu: number | null;
  url: string;
  vramMb: number;
  priority: number;
  container: 'running' | 'stopped' | 'missing' | 'unknown';
  lastError: string | null;
  /** The release the service is pinned to and the one on the host; null when unpinned. */
  release: ReleaseView | null;
};

export type FleetGpuView = {
  host: string;
  index: number;
  name: string;
  vramMb: number;
  /** Declared VRAM of services up or coming up on it. */
  committedMb: number;
  /** nvidia-smi reading, when the host gives one. */
  usedMb: number | null;
};

export type FleetActionRecord = FleetAction & { at: string; ok: boolean; error: string | null };

export type FleetSnapshot = {
  at: string;
  pollSec: number;
  demand: Demand;
  services: FleetServiceView[];
  gpus: FleetGpuView[];
  actions: FleetActionRecord[];
};
