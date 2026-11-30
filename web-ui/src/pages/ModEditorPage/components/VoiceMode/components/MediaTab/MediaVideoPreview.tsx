import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../../../../../api';
import type { VideoAsset } from '../../../../../../api';
import { ModalShell } from '../../../../../../components/ModalShell';
import s from './MediaTab.module.scss';

export interface MediaVideoPreviewProps {
  modId: number;
  asset: VideoAsset;
  onClose: () => void;
}

type Phase =
  | { kind: 'starting' }
  | { kind: 'converting'; jobId: number }
  | { kind: 'ready' }
  | { kind: 'failed'; error: string };

/**
 * The cutscene in a popup, with the dub (or the original narration before the
 * first dub). The first opening of a sound has the server convert the Bink video
 * once; the popup waits for that job and plays the cached MP4 every time after.
 */
export const MediaVideoPreview = ({ modId, asset, onClose }: MediaVideoPreviewProps) => {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase>({ kind: 'starting' });

  useEffect(() => {
    let live = true;
    setPhase({ kind: 'starting' });
    api.video
      .preview(modId, asset.id)
      .then((res) => {
        if (live)
          setPhase(res.ready ? { kind: 'ready' } : { kind: 'converting', jobId: res.jobId });
      })
      .catch((err: unknown) => {
        if (live)
          setPhase({ kind: 'failed', error: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      live = false;
    };
  }, [modId, asset.id, asset.dub_version]);

  const jobId = phase.kind === 'converting' ? phase.jobId : null;
  const job = useQuery({
    queryKey: ['video-preview-job', jobId],
    queryFn: () => api.video.previewStatus(jobId!),
    enabled: jobId != null,
    refetchInterval: 2000,
  });
  const jobStatus = job.data?.status;
  const jobError = job.data?.error ?? (job.error instanceof Error ? job.error.message : null);
  useEffect(() => {
    if (jobId == null) return;
    if (jobStatus === 'completed') setPhase({ kind: 'ready' });
    else if (jobStatus === 'failed' || jobStatus === 'cancelled' || job.isError) {
      setPhase({ kind: 'failed', error: jobError ?? t('video.preview.failed') });
    }
  }, [jobId, jobStatus, jobError, job.isError, t]);

  return (
    <ModalShell onClose={onClose} title={asset.file_name} size="xl">
      {phase.kind === 'ready' ? (
        <video
          className={s.previewVideo}
          src={api.video.previewUrl(modId, asset.id, asset.dub_version)}
          controls
          autoPlay
          playsInline
          aria-label={t('video.preview.title', { file: asset.file_name })}
        />
      ) : phase.kind === 'failed' ? (
        <p className={s.previewError} role="alert">
          {t('video.preview.failed')}: {phase.error}
        </p>
      ) : (
        <div className={s.previewWait} role="status">
          <span className={s.previewSpinner} aria-hidden />
          <p>{t('video.preview.preparing')}</p>
          <p className={s.hint}>{t('video.preview.preparingHint')}</p>
        </div>
      )}
    </ModalShell>
  );
};
