import { fireEvent, render, screen } from '@testing-library/react';
import i18n from 'i18next';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import '../../../i18n';
import { VoiceEffortResultDialog } from '../VoiceEffortResultDialog';

const RESULT = {
  modId: 7,
  takes: 1200,
  measured: 800,
  failed: 3,
  spokenTakes: 1100,
  judgedTakes: 1045,
  speakers: 14,
  speakersWithBaseline: 9,
  takesWithoutBaseline: 40,
  shouting: 61,
  loud: 12,
  whisper: 146,
  skipped: false,
};

describe('VoiceEffortResultDialog', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en');
  });

  it('lists what the analysis found and closes', () => {
    const onClose = vi.fn();
    render(<VoiceEffortResultDialog result={RESULT} modName="Base" onClose={onClose} />);

    for (const value of ['1200', '800', '3', '61', '12', '146']) {
      expect(screen.getByText(value)).toBeInTheDocument();
    }
    // Failed takes get the "tried again next time" note.
    expect(screen.getByText(/tried again the next time the mod is analyzed/)).toBeInTheDocument();
    // Lines left out by small voices are explained, not just counted.
    expect(screen.getByText(/lines of smaller voices get no tag/)).toBeInTheDocument();

    // The header's close button and the footer's both close it; press the footer's.
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(onClose).toHaveBeenCalled();
  });
});
