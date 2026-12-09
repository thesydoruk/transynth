/**
 * The separation of one original voice file: what audio-intel made of it and
 * which of its voices the line belongs to.
 *
 * `stems.json` sits beside the tracks (`voiceStemsDir`) and says everything a
 * take needs without the database: the speaker tracks, the bed, the transcript
 * and the main speaker. audio-intel's own result is kept whole in `result.json`.
 * Tracks are FLAC of exactly what the service returned: nothing is resampled,
 * mixed down or cut on the way.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { voiceStemFile, voiceStemsDir } from '../../modStorage';

/**
 * What separates a file, apart from the file. Raise it when audio-intel's
 * separation, the request sent to it or the choice of the main speaker change:
 * every stored separation becomes an older one, and every take made from one
 * goes stale.
 */
const SEPARATION_ENGINE = 'audio-intel-3.2-separate-align/1';

export const VOICE_STEMS_VERSION = crypto
  .createHash('sha256')
  .update(SEPARATION_ENGINE)
  .digest('hex');

export type VoiceStemSpeaker = {
  /** audio-intel's speaker id (`SPEAKER_00`…). */
  id: string;
  file: string;
  speechSec: number;
  /** What the service heard this speaker say. */
  text: string;
};

export type VoiceStemSegment = { start: number; end: number; speaker: string | null; text: string };

export type VoiceStemFlags = {
  /** Two speakers fit the line about equally well, or none of them does. */
  mainUncertain: boolean;
  /** Another speaker says words of their own; they stay in the original language. */
  otherSpeaks: boolean;
  /** No speaker was found; the speech stem stands in for the main track. */
  noSpeaker: boolean;
};

export type VoiceStemsManifest = {
  version: string;
  sourceSha1: string;
  durationSec: number | null;
  /** Speaker id of the line's voice; null when the speech stem stands in. */
  mainSpeaker: string | null;
  /** The file the line's clean voice is in. */
  mainFile: string;
  speakers: VoiceStemSpeaker[];
  /** The original where nobody speaks, the separated background under speech. */
  backgroundFile: string | null;
  /** All voices together. */
  speechFile: string | null;
  segments: VoiceStemSegment[];
  flags: VoiceStemFlags;
};

export const MANIFEST_FILE = 'stems.json';
export const RESULT_FILE = 'result.json';

/** A stored separation with its tracks resolved to paths. */
export type VoiceStems = VoiceStemsManifest & {
  dir: string;
  mainPath: string;
  backgroundPath: string | null;
  /** Tracks of the speakers that are not the line's, kept as recorded in the mix. */
  otherPaths: string[];
};

export const resolveVoiceStems = (dir: string, manifest: VoiceStemsManifest): VoiceStems => ({
  ...manifest,
  dir,
  mainPath: voiceStemFile(dir, manifest.mainFile),
  backgroundPath: manifest.backgroundFile ? voiceStemFile(dir, manifest.backgroundFile) : null,
  otherPaths: manifest.speakers
    .filter((speaker) => speaker.id !== manifest.mainSpeaker)
    .map((speaker) => voiceStemFile(dir, speaker.file)),
});

/** The current separation of a file, or null when it has none (or its files are gone). */
export const readVoiceStems = (sourceSha1: string): VoiceStems | null => {
  const dir = voiceStemsDir(sourceSha1, VOICE_STEMS_VERSION);
  let manifest: VoiceStemsManifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST_FILE), 'utf8'));
  } catch {
    return null;
  }
  if (manifest.version !== VOICE_STEMS_VERSION) return null;
  const stems = resolveVoiceStems(dir, manifest);
  if (!fs.existsSync(stems.mainPath)) return null;
  return stems;
};

/**
 * {@link readVoiceStems} off the event loop: a job reading thousands of takes in
 * parallel would otherwise wait on the disk in its only thread.
 */
export const readVoiceStemsAsync = async (sourceSha1: string): Promise<VoiceStems | null> => {
  const dir = voiceStemsDir(sourceSha1, VOICE_STEMS_VERSION);
  let manifest: VoiceStemsManifest;
  try {
    manifest = JSON.parse(await fs.promises.readFile(path.join(dir, MANIFEST_FILE), 'utf8'));
  } catch {
    return null;
  }
  if (manifest.version !== VOICE_STEMS_VERSION) return null;
  const stems = resolveVoiceStems(dir, manifest);
  try {
    await fs.promises.access(stems.mainPath);
  } catch {
    return null;
  }
  return stems;
};

/** Write the manifest last, atomically: a separation without one does not exist. */
export const writeVoiceStemsManifest = (dir: string, manifest: VoiceStemsManifest): void => {
  const tmp = path.join(dir, `${MANIFEST_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2));
  fs.renameSync(tmp, path.join(dir, MANIFEST_FILE));
};
