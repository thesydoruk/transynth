import { useEffect } from 'react';
import type { useVoiceData } from './useVoiceData';
import type { useVoiceState } from './useVoiceState';

/**
 * Keep a visible speaker selected, and step through the visible speakers
 * (the keyboard's ↑↓ in the search box).
 */
export const useSpeakerStepping = (
  state: ReturnType<typeof useVoiceState>,
  data: ReturnType<typeof useVoiceData>,
) => {
  useEffect(() => {
    if (data.visibleSpeakers.length === 0) return;
    if (
      !state.speakerKey ||
      !data.visibleSpeakers.some((speaker) => speaker.key === state.speakerKey)
    ) {
      state.setSpeakerKey(data.visibleSpeakers[0]!.key);
    }
  }, [state.speakerKey, state.setSpeakerKey, data.visibleSpeakers]);

  return (delta: number) => {
    if (data.visibleSpeakers.length === 0) return;
    const current = data.visibleSpeakers.findIndex((speaker) => speaker.key === data.activeKey);
    const next =
      current < 0
        ? delta > 0
          ? 0
          : data.visibleSpeakers.length - 1
        : Math.min(Math.max(current + delta, 0), data.visibleSpeakers.length - 1);
    state.setSpeakerKey(data.visibleSpeakers[next]!.key);
  };
};
