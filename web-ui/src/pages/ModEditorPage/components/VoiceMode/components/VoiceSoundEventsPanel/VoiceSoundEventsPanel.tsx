import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { VoiceSoundEventsJobStatus } from '../../../../../../api';
import styles from '../DesignedVoicePanel/DesignedVoicePanel.module.scss';
import { useVoiceSoundEvents } from './useVoiceSoundEvents';

const jobLine = (job: VoiceSoundEventsJobStatus, t: TFunction) => {
  if (job.status === 'running') {
    return job.total > 0
      ? t('voice.sounds.running', { done: job.done, total: job.total })
      : t('voice.sounds.waiting');
  }
  if (job.status === 'failed') return t('voice.sounds.failed', { error: job.error ?? '' });
  if (job.status === 'cancelled') return t('voice.sounds.cancelled');
  const result = job.result ?? {};
  return t('voice.sounds.done', {
    listened: result.listened ?? 0,
    withSounds: result.withSounds ?? 0,
    unremarked: result.unremarked ?? 0,
    failed: result.failed ?? 0,
  });
};

/**
 * The mod's sound detection (`voice-sound-events`) while it runs and after;
 * it is started from the speaker's and the mod's voice menus.
 */
export const VoiceSoundEventsPanel = ({ modId }: { modId: number }) => {
  const { t } = useTranslation();
  const sounds = useVoiceSoundEvents(modId);
  const { job, running } = sounds;
  if (!job && !sounds.error) return null;

  return (
    <section className={styles.panel} aria-label={t('voice.sounds.title')}>
      <div className={styles.row}>
        <span className={styles.label}>{t('voice.sounds.title')}</span>
        {job && (
          <span
            className={job.status === 'failed' ? styles.errorInline : styles.status}
            onClick={running ? undefined : sounds.dismissJob}
          >
            {jobLine(job, t)}
          </span>
        )}
        {job?.status === 'running' && (
          <button
            type="button"
            className={styles.button}
            disabled={sounds.stop.isPending}
            onClick={() => sounds.stop.mutate()}
          >
            {t('voice.sounds.stop')}
          </button>
        )}
      </div>
      {sounds.error && (
        <p className={styles.error} role="alert" onClick={sounds.dismissError}>
          {sounds.error}
        </p>
      )}
    </section>
  );
};
