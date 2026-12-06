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
const MATCH_OPTIONS: Record<DesignedVoiceMatchKind, { blocks?: string[]; pitchRange?: number }> = {
  auto: {},
  human: {
    blocks: ['band', 'peak', 'drive', 'crush', 'chorus', 'reverb', 'noise', 'compress', 'echo'],
  },
  robot: { pitchRange: 0 },
};

/**
 * Match the speaker's effect to their original takes (voice-fx), and show the
 * chain that was matched. The speaker's lines must be converted first: the fit
 * compares originals with the same lines in the new voice.
 */
export const MatchEffectRow = ({
  modId,
  speakerKey,
  state,
  targetLang,
}: {
  modId: number;
  speakerKey: string;
  state: SupportedDesignedVoices;
  targetLang: string;
}) => {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const key = speakerKey.toLowerCase();
  const [kind, setKind] = useState<DesignedVoiceMatchKind>('auto');
  const [jobId, setJobId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runningId =
    state.jobs.find(
      (job) => job.kind === 'voice-match-effect' && job.speakerKey?.toLowerCase() === key,
    )?.jobId ?? null;
  const job = useDesignedVoiceJob(modId, jobId ?? runningId);
  const start = useMutation({
    mutationFn: () =>
      api.designedVoices.matchEffect(modId, { speakerKey, ...MATCH_OPTIONS[kind] }, targetLang),
    onSuccess: ({ jobId: id }) => {
      setError(null);
      setJobId(id);
      void qc.invalidateQueries({ queryKey: designedVoicesKey(modId) });
    },
    onError: (err) => setError(err instanceof Error ? err.message : String(err)),
  });

  const assignment = state.assignments[key];
  if (!assignment) return null;
  const matched = assignment.matchedEffect;
  const running = job?.status === 'running' || start.isPending;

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

  return (
    <div className={styles.row}>
      <button
        type="button"
        className={styles.button}
        disabled={running}
        title={t('voice.designed.matchTitle')}
        onClick={() => start.mutate()}
      >
        {t(matched ? 'voice.designed.matchAgain' : 'voice.designed.match')}
      </button>
      <select
        className={styles.select}
        value={kind}
        disabled={running}
        aria-label={t('voice.designed.matchKind')}
        title={t('voice.designed.matchKind')}
        onChange={(event) => setKind(event.target.value as DesignedVoiceMatchKind)}
      >
        {(Object.keys(MATCH_OPTIONS) as DesignedVoiceMatchKind[]).map((option) => (
          <option key={option} value={option}>
            {t(`voice.designed.matchKinds.${option}`)}
          </option>
        ))}
      </select>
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
      {error && (
        <span className={styles.errorInline} role="alert" onClick={() => setError(null)}>
          {error}
        </span>
      )}
    </div>
  );
};
