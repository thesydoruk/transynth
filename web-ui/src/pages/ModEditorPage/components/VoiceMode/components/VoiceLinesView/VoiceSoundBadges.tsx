import { useTranslation } from 'react-i18next';
import type { VoiceLinePreview, VoiceSoundEvent } from '../../../../../../api';
import styles from './VoiceSoundBadges.module.scss';

const seconds = (value: number): string => value.toFixed(1);

/**
 * The sounds heard in the line's original: one chip per kind, dimmed when the
 * line's text or actor note already mentions it. Shown only; synthesis does
 * not read them.
 */
export const VoiceSoundBadges = ({ line }: { line: VoiceLinePreview }) => {
  const { t } = useTranslation();
  const events = line.soundEvents ?? [];
  if (events.length === 0) return null;
  const byKind = new Map<VoiceSoundEvent['kind'], VoiceSoundEvent[]>();
  for (const event of events) byKind.set(event.kind, [...(byKind.get(event.kind) ?? []), event]);
  return (
    <>
      {[...byKind].map(([kind, list]) => {
        const remarked = list.every((event) => event.remarked);
        const title = list
          .map((event) =>
            t('voice.sounds.badgeTitle', {
              label: event.label,
              start: seconds(event.start),
              end: seconds(event.end),
              score: event.score.toFixed(2),
            }),
          )
          .concat(remarked ? [t('voice.sounds.remarked')] : [])
          .join('\n');
        return (
          <span
            key={kind}
            className={`${styles.badge} ${remarked ? styles.remarked : ''}`}
            title={title}
          >
            {t(`voice.sounds.kind.${kind}`)}
            {list.length > 1 ? ` ×${list.length}` : ''}
          </span>
        );
      })}
    </>
  );
};
