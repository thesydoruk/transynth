import { useTranslation } from 'react-i18next';
import { useModAiJobsForMod } from '../../../../../../hooks/useModAiJobsForMod';
import { stopModVoiceEffort } from '../../../../../../modAiVoiceEffortRunner';
import styles from '../DesignedVoicePanel/DesignedVoicePanel.module.scss';

/**
 * The mod's shout and whisper detection (`voice-effort`) while it runs and just
 * after; the editor starts it from the voice menus. The full result opens in
 * the effort result dialog when it completes.
 */
export const VoiceEffortJobPanel = ({ modId }: { modId: number }) => {
  const { t } = useTranslation();
  const job = useModAiJobsForMod(modId).voiceEffort;
  if (job.status === 'idle') return null;
  const active = job.status === 'running' || job.status === 'stopping';
  const line =
    job.status === 'failed'
      ? t('voice.effortJob.failed', { error: job.error ?? '' })
      : job.status === 'cancelled'
        ? t('voice.effortJob.cancelled')
        : job.status === 'completed'
          ? t('voice.effortJob.done')
          : job.total > 0
            ? t('voice.effortJob.running', { done: job.done, total: job.total })
            : t('voice.effortJob.waiting');
  return (
    <section className={styles.panel} aria-label={t('voice.effortJob.title')}>
      <div className={styles.row}>
        <span className={styles.label}>{t('voice.effortJob.title')}</span>
        <span className={job.status === 'failed' ? styles.errorInline : styles.status}>{line}</span>
        {active && (
          <button
            type="button"
            className={styles.button}
            disabled={job.status === 'stopping'}
            onClick={() => void stopModVoiceEffort(modId, job.jobId)}
          >
            {t('voice.effortJob.stop')}
          </button>
        )}
      </div>
    </section>
  );
};
