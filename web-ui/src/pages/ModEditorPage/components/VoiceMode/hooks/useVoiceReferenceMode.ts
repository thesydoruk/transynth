import { useQuery } from '@tanstack/react-query';
import { api } from '../../../../../api';

/**
 * What synthesis takes as the reference for a speaker's lines: each line's own
 * original (`line`, the default), one clip for every line (`speaker`), or, on
 * a game dubbed in designed voices, the line in the new voice (`designed`).
 */
export type VoiceReferenceMode = 'line' | 'speaker' | 'designed';

export const useVoiceReferenceMode = (designedVoices: boolean): VoiceReferenceMode => {
  const { data } = useQuery({
    queryKey: ['projectSettings'],
    queryFn: () => api.projectSettings.getAll(),
    staleTime: 30_000,
  });
  if (designedVoices) return 'designed';
  return data?.['voice.line_reference'] === false ? 'speaker' : 'line';
};
