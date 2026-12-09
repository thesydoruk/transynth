import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { ConfirmModal } from '../../components/ConfirmModal';
import { PageHeader } from '../../components/PageHeader';
import { TableScroll } from '../../components/TableScroll';
import { JobRow } from './JobRow';
import { STATUS_FILTERS, isLiveJob, useJobsPage, type StatusFilter } from './useJobsPage';
import s from './JobsPage.module.scss';

/**
 * Every job of the game's mods — running, queued, failed, stopped and recently done —
 * with Stop for the live ones. Route: /games/:gameId/jobs.
 */
export const JobsPage = () => {
  const { t } = useTranslation();
  const { gameId = '' } = useParams<{ gameId: string }>();
  const p = useJobsPage(gameId);
  const liveCount = p.jobs?.filter(isLiveJob).length ?? 0;

  return (
    <div className={s.page}>
      <PageHeader title={t('jobsPage.title')} description={t('jobsPage.description')} />

      <div className={s.toolbar}>
        <label className={s.filterLabel}>
          {t('jobsPage.statusFilter')}
          <select
            className={s.select}
            value={p.status}
            onChange={(e) => p.setStatus(e.target.value as StatusFilter)}
          >
            {STATUS_FILTERS.map((value) => (
              <option key={value} value={value}>
                {t(`jobsPage.filters.${value}`)}
              </option>
            ))}
          </select>
        </label>
        <label className={s.filterLabel}>
          {t('jobsPage.kindFilter')}
          <select className={s.select} value={p.kind} onChange={(e) => p.setKind(e.target.value)}>
            <option value="">{t('common.all')}</option>
            {p.kinds.map((kind) => (
              <option key={kind} value={kind}>
                {t(`jobsPage.kinds.${kind}`, { defaultValue: kind })}
              </option>
            ))}
          </select>
        </label>
        <span className={s.total}>
          {t('jobsPage.summary', { count: p.visible.length, live: liveCount })}
        </span>
      </div>

      {p.stop.isError && <div className={s.error}>{String(p.stop.error)}</div>}

      {p.isLoading ? (
        <div className={s.center}>{t('common.loading')}</div>
      ) : p.loadError ? (
        <div className={s.error}>{String(p.loadError)}</div>
      ) : p.visible.length === 0 ? (
        <div className={s.center}>{t(p.jobs?.length ? 'jobsPage.noMatch' : 'jobsPage.empty')}</div>
      ) : (
        <TableScroll minWidth={900} stickyActions cards>
          <table className={s.table}>
            <thead>
              <tr>
                <th className={s.thId}>{t('jobsPage.cols.id')}</th>
                <th className={s.th}>{t('jobsPage.cols.kind')}</th>
                <th className={s.th}>{t('jobsPage.cols.mod')}</th>
                <th className={s.thStatus}>{t('jobsPage.cols.status')}</th>
                <th className={s.th}>{t('jobsPage.cols.progress')}</th>
                <th className={s.thTime}>{t('jobsPage.cols.started')}</th>
                <th className={s.thTime}>{t('jobsPage.cols.finished')}</th>
                <th className={s.thActions} />
              </tr>
            </thead>
            <tbody>
              {p.visible.map((job) => (
                <JobRow
                  key={job.jobId}
                  gameId={gameId}
                  job={job}
                  onStop={p.setStopping}
                  stopDisabled={p.stop.isPending}
                />
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}

      {p.stopping && (
        <ConfirmModal
          title={t('jobsPage.stopTitle', { id: p.stopping.jobId })}
          message={t('jobsPage.stopMessage', {
            kind: t(`jobsPage.kinds.${p.stopping.kind}`, { defaultValue: p.stopping.kind }),
            mod: p.stopping.modName ?? t('jobsPage.wholeGame'),
          })}
          confirmLabel={t('jobsPage.stop')}
          pending={p.stop.isPending}
          onConfirm={() => p.stopping && p.stop.mutate(p.stopping)}
          onClose={() => p.setStopping(null)}
        />
      )}
    </div>
  );
};
