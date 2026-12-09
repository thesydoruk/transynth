import { useTranslation } from 'react-i18next';
import type { CircularProgressButtonMenuItem } from '../../../../../components/CircularProgressButton';
import { useStartVoiceSeparate } from '../../../../../hooks/useStartVoiceSeparate';

/**
 * The speaker's voice menu items besides synthesis: separate the voice from
 * the background in their originals, then whatever the designed voices add.
 */
export const useSpeakerVoiceMenuExtras = (opts: {
  modId: number;
  speakerKey: string | null;
  srcLang: string;
  targetLang: string;
  designedItems: CircularProgressButtonMenuItem[];
}): CircularProgressButtonMenuItem[] => {
  const { modId, speakerKey, srcLang, targetLang } = opts;
  const { t } = useTranslation();
  const startSeparate = useStartVoiceSeparate();
  if (!speakerKey) return [];
  return [
    {
      label: t('voice.separate.menu'),
      onClick: () => startSeparate(modId, srcLang, targetLang, speakerKey),
    },
    ...opts.designedItems,
  ];
};
