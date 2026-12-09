import { SERVICE_LABELS } from '../services/kinds';
import type { DependencyService } from './errors';

const serviceLabel = (service: DependencyService): string => SERVICE_LABELS[service];

export const formatDependencyWaitFailed = (args: {
  service: DependencyService;
  spentAttempts: number;
  error: string;
}): string =>
  `${serviceLabel(args.service)} health check failed (attempt ${args.spentAttempts}); the job waits until it answers: ${args.error}`;

export const formatDependencyWaitRecovered = (args: {
  service: DependencyService;
  spentAttempts: number;
}): string =>
  `${serviceLabel(args.service)} is healthy again after ${args.spentAttempts} failed health checks`;
