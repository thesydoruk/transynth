import { useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { VoiceSeparateJobStatus, VoiceSeparateThen } from '../../../../../../api';
import styles from '../DesignedVoicePanel/DesignedVoicePanel.module.scss';
import { useVoiceSeparate } from './useVoiceSeparate';

export interface VoiceSeparatePanelProps {
  modId: number;
  speakerKey: string | null;
  srcLang: string;
  targetLang: string;
  /** The speaker has a designed voice, so a conversion can follow. */
  designedVoice: boolean;
}

const THEN: ('' | VoiceSeparateThen)[] = ['', 'generate', 'convert', 'convert-generate'];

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
 * Split the original takes into the line's speaker, other voices and the bed
 * (`voice-separate`): synthesis and conversion wait for it.
 */
export const VoiceSeparatePanel = ({
  modId,
  speakerKey,
  srcLang,
  targetLang,
  designedVoice,
}: VoiceSeparatePanelProps) => {
  const { t } = useTranslation();
  const separate = useVoiceSeparate(modId, srcLang, targetLang);
  const [then, setThen] = useState<'' | VoiceSeparateThen>('');
  const { job, running } = separate;
  const start = (wholeMod: boolean) =>
    separate.start.mutate({
      ...(wholeMod || !speakerKey ? {} : { speakerKey }),
      ...(then ? { then } : {}),
    });

  return (
    <section className={styles.panel} aria-label={t('voice.separate.title')}>
      <div className={styles.row}>
        <span className={styles.label}>{t('voice.separate.title')}</span>
        <button
          type="button"
          className={styles.button}
          disabled={running || !speakerKey}
          title={t('voice.separate.speakerTitle')}
          onClick={() => start(false)}
        >
          {t('voice.separate.speaker')}
        </button>
        <button
          type="button"
          className={styles.button}
          disabled={running}
          title={t('voice.separate.modTitle')}
          onClick={() => start(true)}
        >
          {t('voice.separate.mod')}
        </button>
        <select
          value={then}
          disabled={running}
          aria-label={t('voice.separate.thenLabel')}
          onChange={(event) => setThen(event.target.value as '' | VoiceSeparateThen)}
        >
          {THEN.filter((option) => designedVoice || !option.startsWith('convert')).map((option) => (
            <option key={option} value={option}>
              {t(`voice.separate.then.${option || 'none'}`)}
            </option>
          ))}
        </select>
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
