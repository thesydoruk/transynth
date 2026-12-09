import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { designedVoiceSampleUrl, type DesignedVoiceJobStatus } from '../../../../../../api';
import { DropdownButton } from '../../../../../../components/DropdownButton';
import { MatchEffectStatus, useMatchEffect } from './MatchEffectRow';
import { NewVoiceForm, type NewVoiceDraft } from './NewVoiceForm';
import { useDesignedVoiceActions, type SupportedDesignedVoices } from './useDesignedVoices';
import { VoiceChoiceSelects } from './VoiceChoiceSelects';
import styles from './DesignedVoicePanel.module.scss';

export interface DesignedVoicePanelProps {
  modId: number;
  speakerKey: string;
  speakerName: string;
  targetLang: string;
  state: SupportedDesignedVoices;
  playingTrack: string | null;
  loadingTrack: string | null;
  onPlayUrl: (key: string, url: string, errorText: string) => void;
}

const isRunning = (job: DesignedVoiceJobStatus | null): boolean => job?.status === 'running';

/**
 * The selected speaker's designed voice: which one they have and its effect,
 * ways to make, upload, pick or delete one, and how the conversion of original
 * takes into it goes (started from the voice menus).
 */
export const DesignedVoicePanel = ({
  modId,
  speakerKey,
  speakerName,
  targetLang,
  state,
  playingTrack,
  loadingTrack,
  onPlayUrl,
}: DesignedVoicePanelProps) => {
  const { t } = useTranslation();
  // The new-voice form and what it starts with; null while it is closed.
  const [form, setForm] = useState<NewVoiceDraft | null>(null);
  // The failed design whose description was offered again and then put away.
  const [dismissedRetry, setDismissedRetry] = useState<number | null>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const actions = useDesignedVoiceActions({ modId, speakerKey, state, targetLang });
  const match = useMatchEffect({ modId, speakerKey, state, targetLang });
  const { designJob, convertJob } = actions;

  const assignment = state.assignments[speakerKey.toLowerCase()];
  const voice = assignment ? state.designs.find((d) => d.id === assignment.designId) : undefined;
  const sampleTrack = voice ? `design:${voice.id}` : null;
  const samplePlaying = sampleTrack != null && playingTrack === sampleTrack;
  const designing = isRunning(designJob) || actions.design.isPending;
  const designSkip = designJob?.status === 'completed' ? designJob.result?.skipped : undefined;
  // A design that did not end in a voice gives its description back to the form.
  const retry =
    designJob?.instruct &&
    (designJob.status === 'failed' || designJob.status === 'cancelled' || designSkip) &&
    designJob.jobId !== dismissedRetry
      ? { jobId: designJob.jobId, instruct: designJob.instruct, sex: designJob.sex ?? null }
      : null;
  const shownForm = designing ? null : (form ?? retry);
  const closeForm = () => {
    setForm(null);
    if (retry) setDismissedRetry(retry.jobId);
  };
  const busy =
    designing ||
    actions.upload.isPending ||
    actions.assign.isPending ||
    actions.setEffect.isPending ||
    actions.forgetEffect.isPending ||
    actions.deleteVoice.isPending;
  const createItems = [
    {
      label: t('voice.designed.createFromText'),
      onClick: () => setForm({ instruct: '', sex: null }),
    },
    ...(voice?.instruct
      ? [
          {
            label: t('voice.designed.fromDescription'),
            onClick: () => setForm({ instruct: voice.instruct ?? '', sex: null }),
          },
        ]
      : []),
    { label: t('voice.designed.upload'), onClick: () => uploadInput.current?.click() },
  ];

  const jobLine = (job: DesignedVoiceJobStatus, waitingKey: string, progressKey: string) =>
    job.total > 0 ? t(progressKey, { done: job.done, total: job.total }) : t(waitingKey);

  let convertLine: string | null = null;
  if (convertJob?.status === 'running') {
    convertLine = jobLine(convertJob, 'voice.designed.convertWaiting', 'voice.designed.converting');
  } else if (convertJob?.status === 'failed') {
    convertLine = t('voice.designed.convertFailed', { error: convertJob.error ?? '' });
  } else if (convertJob?.status === 'cancelled') {
    convertLine = t('voice.designed.convertCancelled');
  } else if (convertJob?.status === 'completed') {
    const result = convertJob.result ?? {};
    convertLine =
      t('voice.designed.convertDone', {
        converted: result.converted ?? 0,
        already: result.alreadyConverted ?? 0,
        failed: result.failed ?? 0,
      }) +
      (convertJob.generateJobId != null
        ? ` ${t('voice.designed.convertQueued', { jobId: convertJob.generateJobId })}`
        : '');
  }

  return (
    <section className={styles.panel} aria-label={t('voice.designed.title')}>
      <div className={styles.row}>
        <span className={styles.label}>{t('voice.designed.title')}</span>
        {voice && sampleTrack ? (
          <button
            type="button"
            className={`${styles.button} ${samplePlaying ? styles.playing : ''}`}
            disabled={loadingTrack === sampleTrack}
            title={t('voice.designed.playSample')}
            onClick={() =>
              onPlayUrl(
                sampleTrack,
                designedVoiceSampleUrl(modId, voice.id),
                t('voice.designed.sampleError'),
              )
            }
          >
            {samplePlaying ? '■' : '▶'} {voice.label ?? `#${voice.id}`}
          </button>
        ) : (
          <span className={styles.muted}>{t('voice.designed.none')}</span>
        )}
        {assignment?.actorSimilarity != null && (
          <span className={styles.muted} title={t('voice.designed.similarityTitle')}>
            {t('voice.designed.similarity', { value: assignment.actorSimilarity.toFixed(2) })}
          </span>
        )}
        <VoiceChoiceSelects
          speakerKey={speakerKey}
          state={state}
          voice={voice}
          busy={busy}
          actions={actions}
          match={match}
        />
        <span className={styles.spacer} />
        <DropdownButton
          label={
            actions.upload.isPending
              ? t('voice.designed.uploading')
              : t('voice.designed.createMenu')
          }
          items={createItems}
          disabled={busy}
          title={t('voice.designed.uploadTitle')}
        />
        <input
          ref={uploadInput}
          type="file"
          accept="audio/*"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) actions.upload.mutate(file);
          }}
        />
      </div>

      {voice?.instruct && (
        <p className={styles.description} title={t('voice.designed.descriptionTitle')}>
          {voice.instruct}
        </p>
      )}

      {shownForm && (
        <NewVoiceForm
          key={`${speakerKey}:${form ? 'own' : `retry-${retry?.jobId}`}:${shownForm.instruct}`}
          disabled={designing}
          initial={shownForm}
          onCreate={(instruct, sex) => {
            actions.dismissError();
            actions.design.mutate({ instruct, sex, label: speakerName || speakerKey });
            closeForm();
          }}
        />
      )}

      {designJob?.status === 'running' && (
        <p className={styles.status}>
          {jobLine(designJob, 'voice.designed.designWaiting', 'voice.designed.designing')}
        </p>
      )}
      {designJob?.status === 'failed' && (
        <p className={styles.error}>
          {t('voice.designed.designFailed', { error: designJob.error ?? '' })}
        </p>
      )}
      {designSkip && (
        <p className={styles.error}>
          {t('voice.designed.designSkipped', {
            separated: designJob?.result?.separatedTakes ?? 0,
            needed: designJob?.result?.needed ?? 0,
          })}
        </p>
      )}

      {convertLine && (
        <div className={styles.row}>
          <span
            className={convertJob?.status === 'failed' ? styles.errorInline : styles.status}
            onClick={isRunning(convertJob) ? undefined : actions.dismissConvert}
          >
            {convertLine}
          </span>
          {isRunning(convertJob) && (
            <button
              type="button"
              className={styles.button}
              disabled={actions.stopConvert.isPending}
              onClick={() => actions.stopConvert.mutate()}
            >
              {t('voice.designed.stop')}
            </button>
          )}
        </div>
      )}

      {voice && <MatchEffectStatus match={match} state={state} speakerKey={speakerKey} />}

      {!state.switchedOn && <p className={styles.note}>{t('voice.designed.switchedOff')}</p>}
      {actions.error && (
        <p className={styles.error} role="alert" onClick={actions.dismissError}>
          {actions.error}
        </p>
      )}
    </section>
  );
};
