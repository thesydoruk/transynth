import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type VoiceSoundEventsJobStatus } from '../../../../../../api';

const JOB_POLL_MS = 1500;

/** Follow and stop the mod's sound detection, picked up after a reload too. */
export const useVoiceSoundEvents = (modId: number) => {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<number | null>(null);

  const running = useQuery({
    queryKey: ['voiceSoundsRunning', modId],
    queryFn: () => api.voiceSoundEvents.running(modId),
    staleTime: 10_000,
  });
  const jobId = running.data?.jobId ?? null;

  const jobQuery = useQuery({
    queryKey: ['voiceSoundsJob', jobId],
    queryFn: () => api.voiceSoundEvents.job(jobId!),
    enabled: jobId != null,
    retry: false,
    refetchInterval: (q) =>
      q.state.status === 'error' || (q.state.data && q.state.data.status !== 'running')
        ? false
        : JOB_POLL_MS,
  });
  const job: VoiceSoundEventsJobStatus | null =
    jobId != null && jobId !== dismissed ? (jobQuery.data ?? null) : null;

  // The lines carry the events: reload them once the job stops.
  const finished = job != null && job.status !== 'running';
  useEffect(() => {
    if (finished) void qc.invalidateQueries({ queryKey: ['voice-speaker-lines', modId] });
  }, [finished, modId, qc]);

  const stop = useMutation({
    mutationFn: () => api.voiceSoundEvents.stop(modId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['voiceSoundsJob', jobId] }),
    onError: (e: Error) => setError(e.message),
  });

  return {
    job,
    running: job?.status === 'running',
    stop,
    error,
    dismissError: () => setError(null),
    dismissJob: () => setDismissed(jobId),
  };
};
