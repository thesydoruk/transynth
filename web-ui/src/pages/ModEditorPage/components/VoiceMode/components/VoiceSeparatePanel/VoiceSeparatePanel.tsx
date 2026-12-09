import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { VoiceSeparateJobStatus } from '../../../../../../api';
import styles from '../DesignedVoicePanel/DesignedVoicePanel.module.scss';
import { useVoiceSeparate } from './useVoiceSeparate';

export interface VoiceSeparatePanelProps {
  modId: number;
}

const jobLine = (job: VoiceSeparateJobStatus, t: TFunction) => {
  if (job.status === 'running') {
    return job.total > 0
      ? t('voice.separate.running', { done: job.done, total: job.total })
      : t('voice.separate.waiting');
  }
  if (job.status === 'failed') return t('voice.separate.failed', { error: job.error ?? '' });
  if (job.status === 'cancelled') return t('voice.separate.cancelled');
  const result = job.result ?? {};
  return t('voice.separate.done', {
    separated: result.separated ?? 0,
    already: result.alreadySeparated ?? 0,
    failed: result.failed ?? 0,
    uncertain: result.mainUncertain ?? 0,
    other: result.otherSpeaks ?? 0,
  });
};

/**
 * The mod's separation of original takes into the line's speaker, other voices
 * and the bed (`voice-separate`), while it runs and after: it is started from
 * the speaker's and the mod's voice menus.
 */
export const VoiceSeparatePanel = ({ modId }: VoiceSeparatePanelProps) => {
  const { t } = useTranslation();
  const separate = useVoiceSeparate(modId);
  const { job, running } = separate;
  if (!job && !separate.error) return null;

  return (
    <section className={styles.panel} aria-label={t('voice.separate.title')}>
      <div className={styles.row}>
        <span className={styles.label}>{t('voice.separate.title')}</span>
        {job && (
          <span
            className={job.status === 'failed' ? styles.errorInline : styles.status}
            onClick={running ? undefined : separate.dismissJob}
          >
            {jobLine(job, t)}
          </span>
        )}
        {job?.status === 'running' && (
          <button
            type="button"
            className={styles.button}
            disabled={separate.stop.isPending}
            onClick={() => separate.stop.mutate()}
          >
            {t('voice.separate.stop')}
          </button>
        )}
      </div>
      {separate.error && (
        <p className={styles.error} role="alert" onClick={separate.dismissError}>
          {separate.error}
        </p>
      )}
    </section>
  );
};
