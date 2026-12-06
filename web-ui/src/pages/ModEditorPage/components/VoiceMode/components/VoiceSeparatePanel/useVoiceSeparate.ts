import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type VoiceSeparateJobStatus, type VoiceSeparateThen } from '../../../../../../api';

const JOB_POLL_MS = 1500;

/**
 * Start, follow and stop the separation of the mod's original takes. A job
 * started in another tab or before a reload is picked up while it runs.
 */
export const useVoiceSeparate = (modId: number, srcLang: string, targetLang: string) => {
  const qc = useQueryClient();
  const [startedId, setStartedId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<number | null>(null);

  const running = useQuery({
    queryKey: ['voiceSeparateRunning', modId],
    queryFn: () => api.voiceStems.running(modId),
    staleTime: 10_000,
  });
  const jobId = startedId ?? running.data?.jobId ?? null;

  const jobQuery = useQuery({
    queryKey: ['voiceSeparateJob', jobId],
    queryFn: () => api.voiceStems.job(jobId!),
    enabled: jobId != null,
    retry: false,
    refetchInterval: (q) =>
      q.state.status === 'error' || (q.state.data && q.state.data.status !== 'running')
        ? false
        : JOB_POLL_MS,
  });
  const job: VoiceSeparateJobStatus | null =
    jobId != null && jobId !== dismissed ? (jobQuery.data ?? null) : null;

  const finished = job != null && job.status !== 'running';
  useEffect(() => {
    if (finished) void qc.invalidateQueries({ queryKey: ['voiceStages', modId] });
  }, [finished, modId, qc]);

  const start = useMutation({
    mutationFn: (input: { speakerKey?: string; then?: VoiceSeparateThen }) =>
      api.voiceStems.separate(modId, input, srcLang, targetLang),
    onSuccess: ({ jobId: id }) => {
      setError(null);
      setStartedId(id);
    },
    onError: (e: Error) => setError(e.message),
  });

  const stop = useMutation({
    mutationFn: () => api.voiceStems.stop(modId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['voiceSeparateJob', jobId] }),
    onError: (e: Error) => setError(e.message),
  });

  return {
    job,
    running: job?.status === 'running' || start.isPending,
    start,
    stop,
    error,
    dismissError: () => setError(null),
    dismissJob: () => setDismissed(jobId),
  };
};
