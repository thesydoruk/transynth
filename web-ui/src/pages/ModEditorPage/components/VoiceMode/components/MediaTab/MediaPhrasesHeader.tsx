import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { VideoAsset } from '../../../../../../api';
import {
  CircularProgressButton,
  type CircularProgressButtonMenuItem,
} from '../../../../../../components/CircularProgressButton';
import { routes } from '../../../../../../routes';
import { ProgressPill } from '../../../DialogsMode/components/ProgressPill';
import row from '../VoiceLinesView/VoiceLineRow.module.scss';
import lv from '../VoiceLinesView/VoiceLinesView.module.scss';
import { MEDIA_PHRASE_FILTERS, formatDuration, formatMiB, mediaLabel } from './mediaPhrases';
import { MediaPlayButton } from './MediaPlayButton';
import type { MediaPhrases } from './useMediaPhrases';
import {
  RESEPARATE_STATUSES,
  isBusyVideo,
  type MediaGate,
  type MediaTabState,
} from './useMediaTab';
import s from './MediaTab.module.scss';

export interface MediaPhrasesHeaderProps {
  gameId: string;
  modId: number;
  asset: VideoAsset;
  tab: MediaTabState;
  phrases: MediaPhrases;
  /** Open the video itself in a popup (its preview is converted on first use). */
  onOpenVideo: () => void;
}

const STATUS_CLASS: Record<string, string> = {
  dubbed: 'statusOk',
  packed: 'statusOk',
  error: 'statusError',
};

/** Sticky context bar of one video: what it is, the jobs that move it on, and the filters. */
export const MediaPhrasesHeader = ({
  gameId,
  modId,
  asset,
  tab,
  phrases,
  onOpenVideo,
}: MediaPhrasesHeaderProps) => {
  const { t } = useTranslation();
  const job = asset.job;
  const busy = isBusyVideo(asset);
  const counts = asset.phrases;
  const percent = job && job.total > 0 ? Math.round((job.done / job.total) * 100) : null;

  /** A menu label carries why the action is off when a host is down; the menu has no tooltips. */
  const label = (key: string, gate: MediaGate) =>
    gate.missing
      ? `${t(key)} — ${t('video.needsHost', { service: gate.missing.toUpperCase() })}`
      : t(key);
  const separateGate = tab.canSeparate(asset);
  const dubGate = tab.canDub(asset);
  const packGate = tab.canPack(asset);
  const separated = RESEPARATE_STATUSES.has(asset.status);
  const menuItems: CircularProgressButtonMenuItem[] = [
    {
      label: label('video.menu.dubChanged', dubGate),
      onClick: () => tab.dub(asset.id, 'changed'),
      disabled: !dubGate.ok,
    },
    {
      label: label('video.menu.dubAll', dubGate),
      onClick: () => tab.dub(asset.id, 'all'),
      disabled: !dubGate.ok,
    },
    {
      label: label(separated ? 'video.actions.reseparate' : 'video.actions.separate', separateGate),
      onClick: () => tab.separate(asset.id),
      disabled: !separateGate.ok,
    },
    ...(separated
      ? [
          {
            label: label('video.actions.refreshTracks', separateGate),
            onClick: () => tab.separate(asset.id, true),
            disabled: !separateGate.ok,
          },
        ]
      : []),
    ...(asset.dub_rel_path
      ? [
          {
            label: label('video.actions.pack', packGate),
            onClick: () => tab.pack(asset.id),
            disabled: !packGate.ok,
          },
        ]
      : []),
  ];

  const jobText = busy
    ? [
        t(`video.status.${asset.status}`, { defaultValue: asset.status }),
        job?.stage && t(`video.stage.${job.stage}`, { defaultValue: job.stage }),
        job && job.total > 0 ? `${job.done}/${job.total}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : null;
  const stoppable = job != null && job.kind !== 'pack';

  return (
    <header className={lv.header}>
      <div className={lv.titleRow}>
        <h2 className={lv.title} title={asset.file_name}>
          {mediaLabel(asset.file_name)}
        </h2>
        <span className={lv.subtitle}>{t('video.phrases.subtitle', { count: counts.total })}</span>
        <span className={lv.subtitle}>
          {formatDuration(asset.duration_s)} · {formatMiB(asset.byte_size)} ·{' '}
          {t('video.tracks', {
            count: asset.track_ids.length,
            source: asset.source_track_id ?? '—',
          })}
        </span>
        {!busy && (
          <span className={s[STATUS_CLASS[asset.status] ?? 'statusMuted']}>
            {t(`video.status.${asset.status}`, { defaultValue: asset.status })}
          </span>
        )}
        <span className={lv.headerSpacer} />
        {jobText && <span className={lv.voiceStatus}>{jobText}</span>}
        {busy ? (
          <CircularProgressButton
            icon="♫"
            progress={percent}
            state="running"
            ariaLabel={t('video.menu.label')}
            title={stoppable ? t('video.menu.running') : (jobText ?? undefined)}
            size="sm"
            disabled={!stoppable}
            onClick={() => job && tab.stop(job)}
          />
        ) : (
          <CircularProgressButton
            icon="♫"
            tone={asset.status === 'error' ? 'danger' : 'default'}
            state={asset.status === 'error' ? 'failed' : undefined}
            ariaLabel={t('video.menu.label')}
            title={t('video.menu.label')}
            size="sm"
            menuItems={menuItems}
          />
        )}
        <ProgressPill
          done={counts.takes}
          total={counts.total}
          showCount
          title={t('video.phrases.dubbedProgress', { done: counts.takes, total: counts.total })}
        />
      </div>

      {busy && (
        <div
          className={lv.jobProgress}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? 0}
          aria-label={t('video.menu.label')}
        >
          <div className={lv.jobProgressFill} style={{ width: `${percent ?? 8}%` }} />
        </div>
      )}

      <div className={lv.controlRow}>
        <div className={lv.chips} role="group" aria-label={t('video.filter.label')}>
          {MEDIA_PHRASE_FILTERS.map((value) => (
            <button
              key={value}
              type="button"
              className={`${lv.chip} ${phrases.filter === value ? lv.chipActive : ''}`}
              onClick={() => phrases.setFilter(value)}
            >
              {t(`video.filter.${value}`)}
              <span className={lv.chipCount}>{phrases.counts[value]}</span>
            </button>
          ))}
        </div>
        <input
          className={lv.find}
          value={phrases.find}
          onChange={(event) => phrases.setFind(event.target.value)}
          placeholder={t('video.phrases.find')}
          aria-label={t('video.phrases.find')}
        />
      </div>

      <div className={s.trackRow}>
        {asset.audio_rel_path && (
          <MediaPlayButton
            trackKey="whole:source"
            playingTrack={phrases.playingTrack}
            loadingTrack={phrases.loadingTrack}
            label={t('video.audio.source')}
            title={t('video.audio.source')}
            onPlay={() => phrases.playWhole('source')}
          />
        )}
        {asset.dub_rel_path && (
          <MediaPlayButton
            trackKey="whole:dub"
            playingTrack={phrases.playingTrack}
            loadingTrack={phrases.loadingTrack}
            label={t('video.audio.dub')}
            title={t('video.audio.dub')}
            onPlay={() => phrases.playWhole('dub')}
          />
        )}
        {asset.audio_rel_path && asset.kind !== 'sound' && (
          <button
            type="button"
            className={row.voiceButton}
            onClick={onOpenVideo}
            title={t('video.preview.openTitle')}
          >
            <span className={row.voiceGlyph} aria-hidden>
              ▣
            </span>
            {t('video.preview.open')}
          </button>
        )}
        <span className={lv.headerSpacer} />
        <Link to={routes.mod(gameId, modId, { signature: 'VIDEO' })} className={s.stringsLink}>
          {t('video.segments.openStrings')}
        </Link>
      </div>

      {asset.error && <p className={lv.error}>{asset.error}</p>}

      {phrases.hiddenCount > 0 && (
        <p className={lv.hiddenNote}>{t('video.phrases.hidden', { count: phrases.hiddenCount })}</p>
      )}
    </header>
  );
};
