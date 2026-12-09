import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type GameJob, type GameJobStatus } from '../../api';

/** Status filter values: one status, or every job still holding a slot. */
export const STATUS_FILTERS = [
  'all',
  'live',
  'running',
  'queued',
  'failed',
  'cancelled',
  'completed',
] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

const LIVE: ReadonlySet<GameJobStatus> = new Set(['running', 'queued', 'stopping']);

export const isLiveJob = (job: GameJob): boolean => LIVE.has(job.status);

const matchesStatus = (job: GameJob, filter: StatusFilter): boolean => {
  if (filter === 'all') return true;
  if (filter === 'live') return isLiveJob(job);
  if (filter === 'running') return job.status === 'running' || job.status === 'stopping';
  return job.status === filter;
};

/** The game's jobs, polled fast while any runs; status and kind filters; Stop. */
export const useJobsPage = (gameId: string) => {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<StatusFilter>('all');
  const [kind, setKind] = useState('');
  const [stopping, setStopping] = useState<GameJob | null>(null);

  const query = useQuery({
    queryKey: ['game-jobs', gameId],
    queryFn: ({ signal }) => api.gameJobs.list(gameId, { signal }),
    refetchInterval: (q) => (q.state.data?.some(isLiveJob) ? 3000 : 15000),
  });

  const jobs = query.data;
  const kinds = useMemo(() => [...new Set((jobs ?? []).map((j) => j.kind))].sort(), [jobs]);
  const visible = useMemo(
    () => (jobs ?? []).filter((j) => matchesStatus(j, status) && (!kind || j.kind === kind)),
    [jobs, status, kind],
  );

  const stop = useMutation({
    mutationFn: (job: GameJob) => api.gameJobs.stop(gameId, job.jobId),
    onSettled: () => {
      setStopping(null);
      void queryClient.invalidateQueries({ queryKey: ['game-jobs', gameId] });
    },
  });

  return {
    jobs,
    visible,
    kinds,
    status,
    setStatus,
    kind,
    setKind,
    isLoading: query.isLoading,
    loadError: query.error,
    stopping,
    setStopping,
    stop,
  };
};
