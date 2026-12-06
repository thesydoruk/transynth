import path from 'node:path';
import type { VoiceFileEntry } from './discoverVoiceFiles';
import { decodeCleanVoiceToReferenceWav } from './stems/cleanVoice';

/**
 * A voiced line's clean voice — its speaker separated from effects, music and
 * other voices (`stems/cleanVoice`) — as a reference WAV. Throws
 * `VoiceNotSeparatedError` when the original file is not separated yet.
 */
export const prepareReferenceAudio = async (
  entry: Pick<VoiceFileEntry, 'absolutePath' | 'ext' | 'lineKey' | 'variant'>,
  tempDir: string,
): Promise<string> => {
  const referencePath = path.join(tempDir, `${entry.lineKey}_${entry.variant}.ref.wav`);
  await decodeCleanVoiceToReferenceWav(entry.absolutePath, referencePath);
  return referencePath;
};
