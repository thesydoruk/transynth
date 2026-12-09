import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { GameJob } from '../../api';
import { Button } from '../../components/Button';
import { routes } from '../../routes';
import { isLiveJob } from './useJobsPage';
import s from './JobsPage.module.scss';

const formatTime = (ms: number | null, lang: string): string =>
  ms == null
    ? '—'
    : new Date(ms).toLocaleString(lang, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

type Props = {
  gameId: string;
  job: GameJob;
  onStop: (job: GameJob) => void;
  stopDisabled: boolean;
};

/** One job: what, whose, how far, when, and why it failed. */
export const JobRow = ({ gameId, job, onStop, stopDisabled }: Props) => {
  const { t, i18n } = useTranslation();
  const pct = job.total > 0 ? Math.min(100, Math.round((job.done / job.total) * 100)) : null;
  const statusLabel = job.interrupted
    ? t('jobsPage.status.interrupted')
    : t(`jobsPage.status.${job.status}`);

  return (
    <tr className={s.tr}>
      <td className={s.tdId} data-label={t('jobsPage.cols.id')}>
        #{job.jobId}
      </td>
      <td className={s.td} data-label={t('jobsPage.cols.kind')}>
        {t(`jobsPage.kinds.${job.kind}`, { defaultValue: job.kind })}
        <div className={s.sub}>{job.kind}</div>
      </td>
      <td className={s.td} data-label={t('jobsPage.cols.mod')}>
        {job.modId != null ? (
          <Link to={routes.mod(gameId, job.modId)} className={s.link}>
            {job.modName ?? `#${job.modId}`}
          </Link>
        ) : (
          <span className={s.dim}>{t('jobsPage.wholeGame')}</span>
        )}
        {job.speakerKey && <div className={s.sub}>{job.speakerKey}</div>}
      </td>
      <td className={s.td} data-label={t('jobsPage.cols.status')}>
        <span className={`${s.pill} ${s[`pill_${job.interrupted ? 'interrupted' : job.status}`]}`}>
          {statusLabel}
        </span>
        {job.error && (
          <div className={s.errorText} title={job.error}>
            {job.error}
          </div>
        )}
      </td>
      <td className={s.td} data-label={t('jobsPage.cols.progress')}>
        {job.total > 0 ? (
          <>
            <div className={s.bar} aria-hidden>
              <div className={s.barFill} style={{ width: `${pct}%` }} />
            </div>
            <span className={s.dim}>
              {t('jobsPage.progress', {
                done: job.done.toLocaleString(i18n.language),
                total: job.total.toLocaleString(i18n.language),
                pct,
              })}
            </span>
          </>
        ) : (
          <span className={s.dim}>—</span>
        )}
      </td>
      <td className={s.tdTime} data-label={t('jobsPage.cols.started')}>
        {formatTime(job.startedAt ?? job.queuedAt, i18n.language)}
      </td>
      <td className={s.tdTime} data-label={t('jobsPage.cols.finished')}>
        {formatTime(job.finishedAt, i18n.language)}
      </td>
      <td className={s.tdActions}>
        {isLiveJob(job) && job.status !== 'stopping' && (
          <Button
            size="sm"
            variant="dangerGhost"
            disabled={stopDisabled}
            onClick={() => onStop(job)}
          >
            {t('jobsPage.stop')}
          </Button>
        )}
      </td>
    </tr>
  );
};
