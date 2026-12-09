import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DesignedVoiceSex } from '../../../../../../api';
import styles from './DesignedVoicePanel.module.scss';

export type NewVoiceDraft = { instruct: string; sex: DesignedVoiceSex | null };

export interface NewVoiceFormProps {
  disabled: boolean;
  /** What the form starts with: an earlier description to change, or one that failed. */
  initial?: NewVoiceDraft;
  /** `sex: null` leaves it to the original actor's pitch. */
  onCreate: (instruct: string, sex: DesignedVoiceSex | null) => void;
}

/** Description of a voice to make: the model reads it in English. */
export const NewVoiceForm = ({ disabled, initial, onCreate }: NewVoiceFormProps) => {
  const { t } = useTranslation();
  const [instruct, setInstruct] = useState(initial?.instruct ?? '');
  const [sex, setSex] = useState<DesignedVoiceSex | ''>(initial?.sex ?? '');

  return (
    <div className={styles.form}>
      <textarea
        className={styles.instruct}
        value={instruct}
        rows={2}
        autoFocus
        placeholder={t('voice.designed.instructPlaceholder')}
        aria-label={t('voice.designed.instructLabel')}
        onChange={(event) => setInstruct(event.target.value)}
      />
      <div className={styles.formSide}>
        <select
          className={styles.select}
          value={sex}
          aria-label={t('voice.designed.sexLabel')}
          onChange={(event) => setSex(event.target.value as DesignedVoiceSex | '')}
        >
          <option value="">{t('voice.designed.sexAuto')}</option>
          <option value="male">{t('voice.designed.sexMale')}</option>
          <option value="female">{t('voice.designed.sexFemale')}</option>
        </select>
        <button
          type="button"
          className={styles.button}
          disabled={disabled || !instruct.trim()}
          onClick={() => onCreate(instruct.trim(), sex || null)}
        >
          {t('voice.designed.create')}
        </button>
      </div>
    </div>
  );
};
