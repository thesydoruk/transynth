import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { useToast } from '../components/Toast';

/**
 * Start separating the voice from the background in a mod's original takes,
 * or one speaker's, from a voice menu. The panel under the speaker follows the
 * job through the mod's running-job query.
 */
export const useStartVoiceSeparate = () => {
  const qc = useQueryClient();
  const { t } = useTranslation();
  const { showToast } = useToast();
  return useCallback(
    (modId: number, srcLang: string, targetLang: string, speakerKey?: string) => {
      api.voiceStems
        .separate(modId, speakerKey ? { speakerKey } : {}, srcLang, targetLang)
        .then(() => {
          showToast(t('voice.separate.waiting'), 'info');
          return qc.invalidateQueries({ queryKey: ['voiceSeparateRunning', modId] });
        })
        .catch((e: Error) => showToast(t('voice.separate.failed', { error: e.message }), 'error'));
    },
    [qc, showToast, t],
  );
};
