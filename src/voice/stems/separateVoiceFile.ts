/**
 * Separate one original voice file through audio-intel and keep what it returns.
 *
 * The file goes in decoded but untouched (its own rate and channels, 32-bit
 * float), the service runs its whole analysis on it — separation, speakers,
 * overlapped speech, transcription with word times, voice prints — and every
 * track comes back as FLAC of the service's own output. The manifest is
 * written last: a separation without one does not exist, so a run killed half
 * way leaves nothing that looks finished.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  deleteSeparationJob,
  downloadSeparationFile,
  submitSeparation,
  waitForSeparation,
  type SeparationResult,
} from '../../audioIntel/jobs';
import { extractXwmFromFuzFile } from '../../formats/fuz';
import { wemCodecOfTake } from '../../formats/wem';
import { voiceStemsDir } from '../../modStorage';
import { execFileAsync } from '../../utils/execFile';
import { ensureDir } from '../../utils/file';
import type { VoiceFileEntry } from '../discoverVoiceFiles';
import { resolveFfmpegPath } from '../voiceToolPaths';
import { decodeWemTakeToWav } from '../wemTakeAudio';
import { pickMainSpeaker } from './mainSpeaker';
import {
  RESULT_FILE,
  VOICE_STEMS_VERSION,
  writeVoiceStemsManifest,
  type VoiceStemSegment,
  type VoiceStemSpeaker,
  type VoiceStemsManifest,
} from './manifest';

/** The original as a lossless WAV for the service: its own rate and channels, float samples. */
export const decodeOriginalForSeparation = async (
  entry: Pick<VoiceFileEntry, 'absolutePath' | 'ext'>,
  workDir: string,
): Promise<string> => {
  const out = path.join(workDir, 'original.wav');
  if (entry.ext === 'wem') {
    // A Wwise take at its own rate; its codec decodes to 16-bit, as the take was made.
    const take = fs.readFileSync(entry.absolutePath);
    await decodeWemTakeToWav(entry.absolutePath, out, wemCodecOfTake(take).takeSampleRate(take));
    return out;
  }
  let input = entry.absolutePath;
  if (entry.ext === 'fuz') {
    try {
      input = path.join(workDir, 'original.xwm');
      fs.writeFileSync(input, extractXwmFromFuzFile(entry.absolutePath));
    } catch (err) {
      // Some mods ship plain audio under a .fuz name; ffmpeg reads it as it is.
      if (!(err instanceof Error) || !/FUZ magic/.test(err.message)) throw err;
      input = entry.absolutePath;
    }
  }
  await execFileAsync(resolveFfmpegPath(), ['-y', '-i', input, '-c:a', 'pcm_f32le', out]);
  return out;
};

/** WAV from the service → FLAC with the same rate, channels and bit depth. */
const toFlac = async (wav: string, flac: string): Promise<void> => {
  await execFileAsync(resolveFfmpegPath(), [
    '-y',
    '-i',
    wav,
    '-c:a',
    'flac',
    '-compression_level',
    '8',
    flac,
  ]);
};

const safeName = (id: string): string => id.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase();

const speakerText = (result: SeparationResult, id: string): string =>
  result.segments
    .filter((segment) => segment.speaker === id)
    .map((segment) => segment.text)
    .join(' ')
    .trim();

export type SeparateVoiceFileInput = {
  entry: Pick<VoiceFileEntry, 'absolutePath' | 'ext'>;
  sourceSha1: string;
  /** The line's text in the source language: it says which voice is the line's. */
  lineText: string;
  srcLang: string;
  /** Scratch directory the caller owns. */
  workDir: string;
  signal?: AbortSignal;
};

export const separateVoiceFile = async (
  input: SeparateVoiceFileInput,
  deps = {
    submit: submitSeparation,
    wait: waitForSeparation,
    download: downloadSeparationFile,
    remove: deleteSeparationJob,
  },
): Promise<VoiceStemsManifest> => {
  const original = await decodeOriginalForSeparation(input.entry, input.workDir);
  const job = await deps.submit(original, {
    language: input.srcLang,
    align: true,
    signal: input.signal,
  });
  try {
    const result = await deps.wait(job, { signal: input.signal, pollMs: 500 });
    const dir = voiceStemsDir(input.sourceSha1, VOICE_STEMS_VERSION);
    ensureDir(dir);
    const fetchTrack = async (name: string, stem: string): Promise<string> => {
      const wav = path.join(input.workDir, `${stem}.wav`);
      await deps.download(job, name, wav, input.signal);
      await toFlac(wav, path.join(dir, `${stem}.flac`));
      return `${stem}.flac`;
    };

    const speakers: VoiceStemSpeaker[] = [];
    for (const [id, name] of Object.entries(result.tracks.speakers ?? {})) {
      const roster = result.speakers.find((speaker) => speaker.id === id);
      speakers.push({
        id,
        file: await fetchTrack(name, `speaker_${safeName(id)}`),
        speechSec: roster?.speech_seconds ?? 0,
        text: speakerText(result, id),
      });
    }
    const backgroundFile = result.tracks.background
      ? await fetchTrack(result.tracks.background, 'background')
      : null;
    const speechFile = result.tracks.speech
      ? await fetchTrack(result.tracks.speech, 'speech')
      : null;

    const choice = pickMainSpeaker(speakers, input.lineText);
    const mainFile =
      speakers.find((speaker) => speaker.id === choice.mainSpeaker)?.file ?? speechFile;
    if (!mainFile) throw new Error('audio-intel returned neither speaker tracks nor speech');
    const segments: VoiceStemSegment[] = result.segments.map((segment) => ({
      start: segment.start,
      end: segment.end,
      speaker: segment.speaker ?? null,
      text: segment.text,
    }));
    fs.writeFileSync(path.join(dir, RESULT_FILE), JSON.stringify(result.raw ?? result, null, 2));
    const manifest: VoiceStemsManifest = {
      version: VOICE_STEMS_VERSION,
      sourceSha1: input.sourceSha1.toLowerCase(),
      durationSec: result.duration ?? null,
      mainSpeaker: choice.mainSpeaker,
      mainFile,
      speakers,
      backgroundFile,
      speechFile,
      segments,
      flags: choice.flags,
    };
    writeVoiceStemsManifest(dir, manifest);
    return manifest;
  } finally {
    await deps.remove(job).catch(() => undefined);
  }
};
