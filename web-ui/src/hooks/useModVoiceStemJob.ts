/**
 * The mod's separation of its original takes (`voice-separate`) or their
 * conversion into the designed voices (`voice-convert`), for the voice slot of
 * the mod's AI controls: the slot shows it while synthesis is idle.
 */
import { useSyncExternalStore } from 'react';
import { api } from '../api';
import {
  getModAiJob,
  subscribeModAiJobs,
  upsertModAiJob,
  type ModAiJobEntry,
} from '../modAiJobsStore';

export type ModVoiceStemKind = 'voice-separate' | 'voice-convert';

const KINDS: ModVoiceStemKind[] = ['voice-separate', 'voice-convert'];

/** i18n key of the running label per kind; the idle label is `jobsPage.kinds.<kind>`. */
export const VOICE_STEM_RUNNING_KEY: Record<ModVoiceStemKind, string> = {
  'voice-separate': 'modEditor.aiVoiceSeparateRunning',
  'voice-convert': 'modEditor.aiVoiceConvertRunning',
};

const STOP: Record<ModVoiceStemKind, (modId: number) => Promise<unknown>> = {
  'voice-separate': (modId) => api.voiceStems.stop(modId),
  'voice-convert': (modId) => api.designedVoices.stopConvert(modId),
};

/** Ask the server to stop the job; the poll settles `stopping` into its final status. */
export const stopModVoiceStemJob = async (entry: ModAiJobEntry): Promise<void> => {
  const kind = entry.kind as ModVoiceStemKind;
  upsertModAiJob(entry.modId, kind, { status: 'stopping' });
  try {
    await STOP[kind](entry.modId);
  } catch {
    // Already finished, or the server is away: the next poll shows what is true.
  }
};

const firstShown = (modId: number): ModAiJobEntry | null => {
  for (const kind of KINDS) {
    const entry = getModAiJob(modId, kind);
    if (entry.status !== 'idle') return entry;
  }
  return null;
};

/** The separation or conversion of this mod the store knows of, or null. */
export const useModVoiceStemJob = (modId: number): ModAiJobEntry | null =>
  useSyncExternalStore(subscribeModAiJobs, () => firstShown(modId));
