import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { useToast } from '../components/Toast';

/**
 * Start listening to a mod's original takes, or one speaker's, for laughs,
 * coughs, sighs, screams and shouts. The panel under the speaker follows the job.
 */
export const useStartVoiceSoundEvents = () => {
  const qc = useQueryClient();
  const { t } = useTranslation();
  const { showToast } = useToast();
  return useCallback(
    (modId: number, speakerKey?: string) => {
      api.voiceSoundEvents
        .start(modId, speakerKey)
        .then(() => {
          showToast(t('voice.sounds.waiting'), 'info');
          return qc.invalidateQueries({ queryKey: ['voiceSoundsRunning', modId] });
        })
        .catch((e: Error) => showToast(t('voice.sounds.failed', { error: e.message }), 'error'));
    },
    [qc, showToast, t],
  );
};
