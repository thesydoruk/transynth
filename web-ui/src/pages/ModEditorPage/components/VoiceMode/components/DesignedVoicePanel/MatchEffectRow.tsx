import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type DesignedVoiceMatchKind } from '../../../../../../api';
import {
  designedVoicesKey,
  useDesignedVoiceJob,
  type SupportedDesignedVoices,
} from './useDesignedVoices';
import styles from './DesignedVoicePanel.module.scss';

/**
 * What the search may do, by the kind of speaker. The style metric does not
 * hear intonation, so a robot's monotone is set by hand; a human voice on a
 * radio or behind a helmet gets no ring, comb or pitch change.
 */
export const MATCH_OPTIONS: Record<
  DesignedVoiceMatchKind,
  { blocks?: string[]; pitchRange?: number }
> = {
  auto: {},
  human: {
    blocks: ['band', 'peak', 'drive', 'crush', 'chorus', 'reverb', 'noise', 'compress', 'echo'],
  },
  robot: { pitchRange: 0 },
};

/**
 * Match the speaker's effect to their original takes (voice-fx). The speaker's
 * lines must be converted first: the fit compares originals with the same
 * lines in the new voice. Started from the effect select.
 */
export const useMatchEffect = (opts: {
  modId: number;
  speakerKey: string;
  state: SupportedDesignedVoices;
  targetLang: string;
}) => {
  const { modId, speakerKey, state, targetLang } = opts;
  const qc = useQueryClient();
  const key = speakerKey.toLowerCase();
  const [jobId, setJobId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runningId =
    state.jobs.find(
      (job) => job.kind === 'voice-match-effect' && job.speakerKey?.toLowerCase() === key,
    )?.jobId ?? null;
  const job = useDesignedVoiceJob(modId, jobId ?? runningId);
  const start = useMutation({
    mutationFn: (kind: DesignedVoiceMatchKind) =>
      api.designedVoices.matchEffect(modId, { speakerKey, ...MATCH_OPTIONS[kind] }, targetLang),
    onSuccess: ({ jobId: id }) => {
      setError(null);
      setJobId(id);
      void qc.invalidateQueries({ queryKey: designedVoicesKey(modId) });
    },
    onError: (err) => setError(err instanceof Error ? err.message : String(err)),
  });
  return {
    job,
    running: job?.status === 'running' || start.isPending,
    start: (kind: DesignedVoiceMatchKind) => start.mutate(kind),
    error,
    dismissError: () => setError(null),
  };
};

/** How the match goes, or the chain that was matched; nothing when there is neither. */
export const MatchEffectStatus = ({
  match,
  state,
  speakerKey,
}: {
  match: ReturnType<typeof useMatchEffect>;
  state: SupportedDesignedVoices;
  speakerKey: string;
}) => {
  const { t } = useTranslation();
  const assignment = state.assignments[speakerKey.toLowerCase()];
  if (!assignment) return null;
  const { job, running } = match;
  const matched = assignment.matchedEffect;

  let line: string | null = null;
  if (job?.status === 'running') {
    line =
      job.stage === 'search' && job.total > 0
        ? t('voice.designed.matching', { done: job.done, total: job.total })
        : t('voice.designed.matchWaiting', {
            stage: t(`voice.designed.matchStages.${job.stage ?? 'queued'}`, {
              defaultValue: job.stage ?? '',
            }),
          });
  } else if (job?.status === 'failed') {
    line = t('voice.designed.matchFailed', { error: job.error ?? '' });
  } else if (matched) {
    line = t('voice.designed.matched', {
      before: matched.distanceBefore.toFixed(2),
      after: matched.distanceAfter.toFixed(2),
      chain: matched.chain.map((step) => step.type).join(' → ') || t('voice.designed.matchedEmpty'),
    });
  }
  if (!line && !match.error) return null;

  return (
    <div className={styles.row}>
      {line && (
        <span
          className={job?.status === 'failed' ? styles.errorInline : styles.status}
          title={matched && !running ? JSON.stringify(matched.chain, null, 1) : undefined}
        >
          {line}
          {matched && !running && matched.designId !== assignment.designId
            ? ` ${t('voice.designed.matchedOtherVoice')}`
            : ''}
        </span>
      )}
      {match.error && (
        <span className={styles.errorInline} role="alert" onClick={match.dismissError}>
          {match.error}
        </span>
      )}
    </div>
  );
};
