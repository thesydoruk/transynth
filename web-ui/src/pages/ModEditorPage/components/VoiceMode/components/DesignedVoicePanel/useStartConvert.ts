import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { CircularProgressButtonMenuItem } from '../../../../../../components/CircularProgressButton';
import { useToast } from '../../../../../../components/Toast';
import { api } from '../../../../../../api';
import { rememberConvert } from './lastConvertJob';
import { designedVoicesKey, type SupportedDesignedVoices } from './useDesignedVoices';

/**
 * Start converting a mod's original takes, or one speaker's, into the designed
 * voices from a voice menu; the speaker's panel follows the job.
 */
export const useStartConvert = () => {
  const qc = useQueryClient();
  const { t } = useTranslation();
  const { showToast } = useToast();
  return useCallback(
    (
      modId: number,
      srcLang: string,
      targetLang: string,
      input: { speakerKey?: string; thenGenerate: boolean },
    ) => {
      api.designedVoices
        .convert(modId, input, srcLang, targetLang)
        .then(({ jobId }) => {
          rememberConvert(modId, jobId);
          showToast(t('voice.designed.convertStarted'), 'info');
          return qc.invalidateQueries({ queryKey: designedVoicesKey(modId) });
        })
        .catch((e: Error) =>
          showToast(t('voice.designed.convertFailed', { error: e.message }), 'error'),
        );
    },
    [qc, showToast, t],
  );
};

/**
 * The voice menu items that convert lines into the designed voices: for one
 * speaker who has a voice, or for the whole mod once any speaker has one. The
 * "and dub" item only while the game dubs in these voices.
 */
export const convertMenuItems = (opts: {
  state: SupportedDesignedVoices | null;
  speakerKey?: string | null;
  start: (input: { speakerKey?: string; thenGenerate: boolean }) => void;
  t: (key: string) => string;
}): CircularProgressButtonMenuItem[] => {
  const { state, speakerKey, start, t } = opts;
  if (!state) return [];
  const forSpeaker = speakerKey !== undefined;
  const has = forSpeaker
    ? speakerKey != null && Boolean(state.assignments[speakerKey.toLowerCase()])
    : Object.keys(state.assignments).length > 0;
  if (!has) return [];
  const disabled = state.jobs.some((job) => job.kind === 'voice-convert');
  const target = forSpeaker && speakerKey ? { speakerKey } : {};
  const prefix = forSpeaker ? 'voice.designed.convertSpeaker' : 'voice.designed.convertMod';
  return [
    { label: t(prefix), disabled, onClick: () => start({ ...target, thenGenerate: false }) },
    ...(state.switchedOn
      ? [
          {
            label: t(`${prefix}Generate`),
            disabled,
            onClick: () => start({ ...target, thenGenerate: true }),
          },
        ]
      : []),
  ];
};
