import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  api,
  type DesignedVoiceJobKind,
  type DesignedVoiceJobStatus,
  type DesignedVoiceSex,
  type DesignedVoicesState,
} from '../../../../../../api';

export type SupportedDesignedVoices = Extract<DesignedVoicesState, { supported: true }>;

export const designedVoicesKey = (modId: number) => ['designedVoices', modId] as const;

const STATE_POLL_MS = 2000;
const JOB_POLL_MS = 1500;

/** Voices, assignments and running jobs of the mod's game; polls while a job runs. */
export const useDesignedVoicesState = (modId: number): SupportedDesignedVoices | null => {
  const query = useQuery({
    queryKey: designedVoicesKey(modId),
    queryFn: () => api.designedVoices.state(modId),
    staleTime: 10_000,
    refetchInterval: (q) => {
      const data = q.state.data;
      return data?.supported && data.jobs.length > 0 ? STATE_POLL_MS : false;
    },
  });
  return query.data?.supported ? query.data : null;
};

/** Follow one job to its end, then reload the voices it may have changed. */
export const useDesignedVoiceJob = (
  modId: number,
  jobId: number | null,
): DesignedVoiceJobStatus | null => {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['designedVoiceJob', jobId],
    queryFn: () => api.designedVoices.job(jobId!),
    enabled: jobId != null,
    retry: false,
    refetchInterval: (q) =>
      q.state.status === 'error' || (q.state.data && q.state.data.status !== 'running')
        ? false
        : JOB_POLL_MS,
  });
  const job = jobId != null ? (query.data ?? null) : null;
  const finished = job != null && job.status !== 'running';
  useEffect(() => {
    if (finished) void qc.invalidateQueries({ queryKey: designedVoicesKey(modId) });
  }, [finished, modId, qc]);
  return job;
};

/**
 * What the panel does for one speaker: make or upload a voice, give or take one,
 * convert lines. A job started here is followed to its result; one that was
 * already running (a reload, another tab) is picked up from the state while it runs.
 */
export const useDesignedVoiceActions = (opts: {
  modId: number;
  speakerKey: string;
  state: SupportedDesignedVoices;
  srcLang: string;
  targetLang: string;
}) => {
  const { modId, speakerKey, state, srcLang, targetLang } = opts;
  const qc = useQueryClient();
  const key = speakerKey.toLowerCase();
  const [designJobs, setDesignJobs] = useState<Record<string, number>>({});
  const [convertJobId, setConvertJobId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const running = (kind: DesignedVoiceJobKind, speaker?: string) =>
    state.jobs.find(
      (job) => job.kind === kind && (speaker == null || job.speakerKey?.toLowerCase() === speaker),
    )?.jobId ?? null;

  const designJob = useDesignedVoiceJob(modId, designJobs[key] ?? running('voice-design', key));
  const convertJob = useDesignedVoiceJob(modId, convertJobId ?? running('voice-convert'));

  const reload = () => qc.invalidateQueries({ queryKey: designedVoicesKey(modId) });
  const onError = (err: unknown) => setError(err instanceof Error ? err.message : String(err));

  const design = useMutation({
    mutationFn: (input: { instruct: string; sex: DesignedVoiceSex | null; label: string }) =>
      api.designedVoices.design(modId, { speakerKey, ...input }, targetLang),
    onSuccess: ({ jobId }) => {
      setDesignJobs((jobs) => ({ ...jobs, [key]: jobId }));
      void reload();
    },
    onError,
  });
  const upload = useMutation({
    mutationFn: (file: File) => api.designedVoices.upload(modId, speakerKey, file),
    onSuccess: reload,
    onError,
  });
  const assign = useMutation({
    mutationFn: (designId: number | null) => api.designedVoices.assign(modId, speakerKey, designId),
    onSuccess: reload,
    onError,
  });
  const setEffect = useMutation({
    mutationFn: (effect: string | null) => api.designedVoices.setEffect(modId, speakerKey, effect),
    onSuccess: reload,
    onError,
  });
  const convert = useMutation({
    mutationFn: (input: { wholeMod: boolean; thenGenerate: boolean }) =>
      api.designedVoices.convert(
        modId,
        { ...(input.wholeMod ? {} : { speakerKey }), thenGenerate: input.thenGenerate },
        srcLang,
        targetLang,
      ),
    onSuccess: ({ jobId }) => {
      setConvertJobId(jobId);
      void reload();
    },
    onError,
  });
  const stopConvert = useMutation({
    mutationFn: () => api.designedVoices.stopConvert(modId),
    onError,
  });

  return {
    designJob,
    convertJob,
    design,
    upload,
    assign,
    setEffect,
    convert,
    stopConvert,
    error,
    dismissError: () => setError(null),
    /** Forget a finished conversion's result line. */
    dismissConvert: () => setConvertJobId(null),
  };
};
