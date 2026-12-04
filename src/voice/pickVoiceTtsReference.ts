import path from 'node:path';
import type { Tx } from '../db';
import { getJobRuntime } from '../pipeline/jobRuntime';
import { writeSystemLog } from '../web/services/systemLog';
import type { VoiceFileEntry } from './discoverVoiceFiles';
import type { ActiveDesignedVoices } from './designed/activeDesignedVoices';
import { pickDesignedVoiceTtsReference } from './designed/designedReference';
import {
  decideVoiceReferenceSource,
  isLineReferenceSuitable,
  isLineReferenceTooLong,
} from './decideVoiceReferenceSource';
import { lookupVoiceSource, type VoiceSourceRow } from './loadVoiceTranslations';
import type { VoiceTtsMarkupStyle } from './prepareVoiceTtsText';
import {
  isManualVoiceReferencePick,
  resolveSpeakerReferenceForSpeaker,
  voiceReferenceEligibilityFromSources,
  type ResolvedSpeakerReference,
} from './speakerReference';
import { getOrDecodeEntryReferenceWav } from './speakerReference/cache';
import { entryReferenceCacheRoot } from './speakerReference/constants';
import { wavDurationSec } from './speakerReference/pcm';
import type { TtsReferenceMode } from './voiceToolPaths';
import { padShortClips, trimmedLineClip, TTS_REFERENCE_MAX_SEC } from './fitTtsReference';
import {
  collectSiblingFallbackClips,
  isUsableSpeakerDefault,
  lineRefClip,
  type VoiceTtsRefClip,
} from './pickShortVoiceReferences';

export type { VoiceTtsRefClip };

export type SpeakerRefCacheEntry = {
  wavPath: string;
  referenceText: string | null;
  resolved: ResolvedSpeakerReference;
};

export type PickedVoiceTtsReference = {
  clips: VoiceTtsRefClip[];
  strategy: 'line' | 'speaker' | 'short_with_default' | 'short_sibling_fallback' | 'line_trimmed';
  /** False when the clips cannot carry the line's timing (an over-long take was replaced or cut). */
  matchTiming?: false;
};

const referenceTextForPick = (
  sources: Map<string, VoiceSourceRow>,
  pick: ResolvedSpeakerReference['pick'],
): string | null => {
  if (isManualVoiceReferencePick(pick)) return null;
  return lookupVoiceSource(sources, pick.lineKey, pick.variant, pick.originPlugin);
};

type SpeakerRefInput = {
  db: Tx;
  modId: number;
  packageDir: string;
  pluginRelPath: string;
  speakerKey: string;
  entry: VoiceFileEntry;
  voiceSources: Map<string, VoiceSourceRow>;
  getSiblingEntries: (speakerKey: string) => VoiceFileEntry[];
  speakerRefCache?: Map<string, SpeakerRefCacheEntry>;
  markup?: VoiceTtsMarkupStyle;
  signal?: AbortSignal;
};

type SpeakerRefResolution = Promise<ResolvedSpeakerReference | null>;

/**
 * One resolution per speaker per job, keyed by the job's `speakerRefCache`.
 * Parallel lines of a speaker await the same sibling scan instead of each
 * running one (and racing over the same cache files). A settled scan stays
 * here, even a failed one, so a speaker without a usable take is scanned once.
 */
const inFlightBySpeakerCache = new WeakMap<
  Map<string, SpeakerRefCacheEntry>,
  Map<string, SpeakerRefResolution>
>();

const resolveSpeakerRefOnce = (input: SpeakerRefInput): SpeakerRefResolution => {
  const cache = input.speakerRefCache;
  if (!cache) return resolveSpeakerRef(input);
  let inFlight = inFlightBySpeakerCache.get(cache);
  if (!inFlight) {
    inFlight = new Map();
    inFlightBySpeakerCache.set(cache, inFlight);
  }
  const pending = inFlight.get(input.speakerKey);
  if (pending) return pending;
  const started = resolveSpeakerRef(input);
  inFlight.set(input.speakerKey, started);
  // A rejected scan (cancel, I/O error) may be retried by the next line.
  started.catch(() => inFlight.delete(input.speakerKey));
  return started;
};

const resolveCachedSpeakerRef = async (input: SpeakerRefInput): SpeakerRefResolution => {
  const cached = input.speakerRefCache?.get(input.speakerKey);
  if (cached) return cached.resolved;
  return resolveSpeakerRefOnce(input);
};

const resolveSpeakerRef = async (input: SpeakerRefInput): SpeakerRefResolution => {
  const resolved = await resolveSpeakerReferenceForSpeaker({
    db: input.db,
    modId: input.modId,
    speakerKey: input.speakerKey,
    preferredEntry: input.entry,
    getFallbackEntries: () => input.getSiblingEntries(input.speakerKey),
    packageDir: input.packageDir,
    pluginRelPath: input.pluginRelPath,
    isEligible: voiceReferenceEligibilityFromSources(input.voiceSources),
    getSourceText: (lineKey, variant, origin) =>
      lookupVoiceSource(input.voiceSources, lineKey, variant, origin),
    markup: input.markup,
    signal: input.signal,
  });
  if (resolved) {
    input.speakerRefCache?.set(input.speakerKey, {
      wavPath: resolved.wavPath,
      referenceText: referenceTextForPick(input.voiceSources, resolved.pick),
      resolved,
    });
  }
  return resolved;
};

const logSiblingFallback = async (
  db: Tx,
  input: {
    modId: number;
    speakerKey: string;
    entry: VoiceFileEntry;
    extras: VoiceTtsRefClip[];
    totalSec: number;
  },
): Promise<void> => {
  const runtime = getJobRuntime();
  await writeSystemLog(db, {
    level: 'info',
    source: 'tts',
    message: 'Short voice line used sibling references (no default speaker ref)',
    jobId: runtime?.jobId,
    jobKind: runtime?.kind,
    modId: input.modId,
    details: {
      speakerKey: input.speakerKey,
      lineKey: input.entry.lineKey,
      variant: input.entry.variant,
      lineFile: input.entry.fileName,
      siblings: input.extras.map((clip) => clip.fileName),
      siblingCount: input.extras.length,
      totalDurationSec: Number(input.totalSec.toFixed(2)),
    },
  });
};

type PickInput = {
  db: Tx;
  modId: number;
  packageDir: string;
  pluginRelPath: string;
  speakerKey: string | null;
  entry: VoiceFileEntry;
  lineEnglishWav: string;
  lineSource: string;
  referenceMode: TtsReferenceMode;
  voiceSources: Map<string, VoiceSourceRow>;
  getSiblingEntries: (speakerKey: string) => VoiceFileEntry[];
  speakerRefCache?: Map<string, SpeakerRefCacheEntry>;
  markup?: VoiceTtsMarkupStyle;
  signal?: AbortSignal;
  /**
   * Set for a game on designed voices: the clips are then the line converted into
   * its speaker's voice and that voice's sample, never the actor's audio. A line
   * that cannot be served that way throws `DesignedVoiceUnavailableError`.
   */
  designedVoices?: ActiveDesignedVoices | null;
};

/**
 * A take longer than the TTS server accepts: the speaker's reference if there is
 * one, else the take cut to the limit. Either way the clip no longer has the
 * line's length, so timing is not matched to it.
 */
const pickForOverlongLine = async (input: PickInput): Promise<PickedVoiceTtsReference> => {
  const speakerKey = input.speakerKey;
  const resolved = speakerKey ? await resolveCachedSpeakerRef({ ...input, speakerKey }) : null;
  if (resolved) {
    const text = referenceTextForPick(input.voiceSources, resolved.pick);
    return {
      clips: [lineRefClip(resolved.wavPath, text, path.basename(resolved.wavPath))],
      strategy: 'speaker',
      matchTiming: false,
    };
  }
  const lineClip = lineRefClip(input.lineEnglishWav, input.lineSource, input.entry.fileName);
  return { clips: [trimmedLineClip(lineClip)], strategy: 'line_trimmed', matchTiming: false };
};

const pickWithinLimits = async (input: PickInput): Promise<PickedVoiceTtsReference> => {
  const lineClip = lineRefClip(input.lineEnglishWav, input.lineSource, input.entry.fileName);
  const lineTooLong = isLineReferenceTooLong(input.lineEnglishWav);
  const decision = decideVoiceReferenceSource(
    input.referenceMode,
    isLineReferenceSuitable(input.lineEnglishWav),
    lineTooLong,
  );

  if (decision.kind === 'line') {
    return { clips: [lineClip], strategy: 'line' };
  }

  const speakerKey = input.speakerKey;
  const resolved = speakerKey ? await resolveCachedSpeakerRef({ ...input, speakerKey }) : null;

  if (decision.kind === 'speaker') {
    if (resolved) {
      return {
        clips: [
          lineRefClip(
            resolved.wavPath,
            referenceTextForPick(input.voiceSources, resolved.pick),
            path.basename(resolved.wavPath),
          ),
        ],
        strategy: 'speaker',
      };
    }
    return { clips: [lineClip], strategy: 'line' };
  }

  if (isUsableSpeakerDefault(resolved, input.entry) && resolved) {
    return {
      clips: [
        lineClip,
        lineRefClip(
          resolved.wavPath,
          referenceTextForPick(input.voiceSources, resolved.pick),
          path.basename(resolved.wavPath),
        ),
      ],
      strategy: 'short_with_default',
    };
  }

  const workDir = path.dirname(input.lineEnglishWav);
  const extras = speakerKey
    ? await collectSiblingFallbackClips(
        input.entry,
        input.getSiblingEntries(speakerKey),
        wavDurationSec(input.lineEnglishWav),
        async (candidate) => {
          try {
            const wavPath = await getOrDecodeEntryReferenceWav(
              candidate,
              entryReferenceCacheRoot(input.modId),
              workDir,
            );
            const durationSec = wavDurationSec(wavPath);
            return durationSec > 0 ? { wavPath, durationSec } : null;
          } catch {
            return null;
          }
        },
        input.voiceSources,
      )
    : { clips: [], totalSec: wavDurationSec(input.lineEnglishWav) };

  if (speakerKey && extras.clips.length > 0) {
    await logSiblingFallback(input.db, {
      modId: input.modId,
      speakerKey,
      entry: input.entry,
      extras: extras.clips,
      totalSec: extras.totalSec,
    });
  }

  return {
    clips: [lineClip, ...extras.clips],
    strategy: 'short_sibling_fallback',
  };
};

/** Line clip first; extra speaker clips only when the original take is short. */
export const pickVoiceTtsReference = async (input: PickInput): Promise<PickedVoiceTtsReference> => {
  if (input.designedVoices) {
    return pickDesignedVoiceTtsReference({
      db: input.db,
      voices: input.designedVoices,
      speakerKey: input.speakerKey,
      entry: input.entry,
      workDir: path.dirname(input.lineEnglishWav),
      lineSource: input.lineSource,
      referenceMode: input.referenceMode,
    });
  }
  if (wavDurationSec(input.lineEnglishWav) > TTS_REFERENCE_MAX_SEC)
    return pickForOverlongLine(input);
  const picked = await pickWithinLimits(input);
  return { ...picked, clips: padShortClips(picked.clips) };
};
