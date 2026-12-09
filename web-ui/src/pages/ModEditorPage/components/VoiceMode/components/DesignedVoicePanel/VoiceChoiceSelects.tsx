import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DesignedVoice, DesignedVoiceMatchKind } from '../../../../../../api';
import { ConfirmModal } from '../../../../../../components/ConfirmModal';
import { MATCH_OPTIONS, type useMatchEffect } from './MatchEffectRow';
import type { SupportedDesignedVoices, useDesignedVoiceActions } from './useDesignedVoices';
import styles from './DesignedVoicePanel.module.scss';

const DELETE = '__delete';
const FORGET = '__forget';
const MATCH = 'match:';

/**
 * The speaker's voice and effect. Besides picking one, each select carries its
 * actions: the voice select deletes the speaker's voice, the effect select
 * matches an effect to the originals or forgets the matched one.
 */
export const VoiceChoiceSelects = ({
  speakerKey,
  state,
  voice,
  busy,
  actions,
  match,
}: {
  speakerKey: string;
  state: SupportedDesignedVoices;
  voice: DesignedVoice | undefined;
  busy: boolean;
  actions: ReturnType<typeof useDesignedVoiceActions>;
  match: ReturnType<typeof useMatchEffect>;
}) => {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState<'voice' | 'effect' | null>(null);
  const assignment = state.assignments[speakerKey.toLowerCase()];
  const matched = assignment?.matchedEffect ?? null;
  const name = voice ? (voice.label ?? `#${voice.id}`) : '';
  const shared =
    voice != null &&
    Object.entries(state.assignments).some(
      ([other, a]) => other !== speakerKey.toLowerCase() && a.designId === voice.id,
    );

  const onVoice = (value: string) => {
    if (value === DELETE) setConfirm('voice');
    else actions.assign.mutate(value ? Number(value) : null);
  };
  const onEffect = (value: string) => {
    if (value === FORGET) setConfirm('effect');
    else if (value.startsWith(MATCH))
      match.start(value.slice(MATCH.length) as DesignedVoiceMatchKind);
    else actions.setEffect.mutate(value || null);
  };

  return (
    <>
      <select
        className={styles.select}
        value={assignment?.designId ?? ''}
        disabled={busy}
        aria-label={t('voice.designed.choose')}
        title={t('voice.designed.choose')}
        onChange={(event) => onVoice(event.target.value)}
      >
        <option value="">{t('voice.designed.noVoiceOption')}</option>
        {state.designs.map((design) => (
          <option key={design.id} value={design.id} title={design.instruct ?? undefined}>
            {design.label ?? `#${design.id}`}
          </option>
        ))}
        {voice && (
          <>
            <option disabled>──────────</option>
            <option value={DELETE}>{t('voice.designed.deleteVoice', { name })}</option>
          </>
        )}
      </select>
      {assignment && state.effects.length > 0 && (
        <select
          className={styles.select}
          value={assignment.effect ?? ''}
          disabled={busy || match.running}
          aria-label={t('voice.designed.effect')}
          title={t('voice.designed.effectTitle')}
          onChange={(event) => onEffect(event.target.value)}
        >
          <option value="">{t('voice.designed.effectNone')}</option>
          {state.effects
            .filter((effect) => effect !== 'matched' || matched)
            .map((effect) => (
              <option key={effect} value={effect}>
                {t(`voice.designed.effects.${effect}`, { defaultValue: effect })}
              </option>
            ))}
          <option disabled>──────────</option>
          {(Object.keys(MATCH_OPTIONS) as DesignedVoiceMatchKind[]).map((kind) => (
            <option key={kind} value={`${MATCH}${kind}`} title={t('voice.designed.matchTitle')}>
              {t('voice.designed.matchOption', { kind: t(`voice.designed.matchKinds.${kind}`) })}
            </option>
          ))}
          {matched && <option value={FORGET}>{t('voice.designed.forgetEffect')}</option>}
        </select>
      )}
      {confirm === 'voice' && voice && (
        <ConfirmModal
          title={t('voice.designed.deleteVoiceConfirmTitle')}
          message={t(
            shared ? 'voice.designed.deleteVoiceShared' : 'voice.designed.deleteVoiceMessage',
            { name },
          )}
          confirmLabel={t('voice.designed.delete')}
          pending={actions.deleteVoice.isPending}
          onConfirm={() =>
            actions.deleteVoice.mutate(voice.id, { onSettled: () => setConfirm(null) })
          }
          onClose={() => setConfirm(null)}
        />
      )}
      {confirm === 'effect' && matched && (
        <ConfirmModal
          title={t('voice.designed.forgetEffectConfirmTitle')}
          message={t('voice.designed.forgetEffectMessage', {
            chain: matched.chain.map((step) => step.type).join(' → ') || '—',
          })}
          confirmLabel={t('voice.designed.delete')}
          pending={actions.forgetEffect.isPending}
          onConfirm={() =>
            actions.forgetEffect.mutate(undefined, { onSettled: () => setConfirm(null) })
          }
          onClose={() => setConfirm(null)}
        />
      )}
    </>
  );
};
