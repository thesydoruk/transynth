import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  api,
  type DesignedVoiceJobKind,
  type DesignedVoiceJobStatus,
  type DesignedVoiceSex,
  type DesignedVoicesState,
} from '../../../../../../api';
import { lastConvert } from './lastConvertJob';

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
 * What the panel does for one speaker: make or upload a voice, give, take or
 * delete one, set or forget the effect, and follow the conversion of lines. A
 * job started here is followed to its result; one that was already running (a
 * reload, another tab, a voice menu) is picked up from the state while it runs.
 */
export const useDesignedVoiceActions = (opts: {
  modId: number;
  speakerKey: string;
  state: SupportedDesignedVoices;
  targetLang: string;
}) => {
  const { modId, speakerKey, state, targetLang } = opts;
  const qc = useQueryClient();
  const key = speakerKey.toLowerCase();
  const [designJobs, setDesignJobs] = useState<Record<string, number>>({});
  const [dismissedConvert, setDismissedConvert] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const running = (kind: DesignedVoiceJobKind, speaker?: string) =>
    state.jobs.find(
      (job) => job.kind === kind && (speaker == null || job.speakerKey?.toLowerCase() === speaker),
    )?.jobId ?? null;

  const designJob = useDesignedVoiceJob(modId, designJobs[key] ?? running('voice-design', key));
  const convertJobId = running('voice-convert') ?? lastConvert(modId);
  const convertJob = useDesignedVoiceJob(
    modId,
    convertJobId !== dismissedConvert ? convertJobId : null,
  );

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
  /** Forget the matched chain; an effect that was the matched one goes off with it. */
  const forgetEffect = useMutation({
    mutationFn: () => {
      const current = state.assignments[key]?.effect ?? null;
      return api.designedVoices.setEffect(
        modId,
        speakerKey,
        current === 'matched' ? null : current,
        true,
      );
    },
    onSuccess: reload,
    onError,
  });
  /**
   * Take the voice from the speaker and delete it with its sample and converted
   * clips; a voice another speaker still has is only taken from this one.
   */
  const deleteVoice = useMutation({
    mutationFn: async (designId: number) => {
      await api.designedVoices.assign(modId, speakerKey, null);
      const shared = Object.entries(state.assignments).some(
        ([other, assignment]) => other !== key && assignment.designId === designId,
      );
      if (!shared) await api.designedVoices.remove(modId, designId);
    },
    onSuccess: reload,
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
    forgetEffect,
    deleteVoice,
    stopConvert,
    error,
    dismissError: () => setError(null),
    /** Forget a finished conversion's result line. */
    dismissConvert: () => setDismissedConvert(convertJobId),
  };
};
