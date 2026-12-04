import type { Tx } from '../../../db';
import {
  designedVoiceStamp,
  loadActiveDesignedVoices,
} from '../../../voice/designed/activeDesignedVoices';
import { resolveVoiceRootRel } from '../../../voice/discoverVoiceFiles';
import {
  loadVoiceSourcesDetailed,
  loadVoiceTranslations,
  lookupVoiceTranslation,
  voiceTranslationMapKey,
} from '../../../voice/loadVoiceTranslations';
import { voiceSpeakerKey } from '../../../voice/speakerReference';
import {
  loadVoiceSimilarityMap,
  loadVoiceSynthesisVersionMap,
  lookupVoiceSimilarity,
  lookupVoiceSynthesisVersion,
} from '../../../voice/voiceSynthesisState';
import {
  isVoiceSynthesisCurrent,
  voiceTtsPayloadVersionFromPrepared,
} from '../../../voice/voiceTtsPayloadVersion';
import {
  prepareVoiceTtsText,
  resolveVoiceLineSkipReason,
  type VoiceTtsSkipReason,
} from '../../../voice/prepareVoiceTtsText';
import {
  loadActiveVoiceEffortTags,
  lookupVoiceEffortTag,
  soundTagsSwitchedOn,
} from '../../../voice/voiceEffortTags';
import { loadImportedMod } from '../../../modImport/importedMod';
import { resolveModVoiceContext } from './context';
import { discoverVoiceEntries } from './voiceEntries';
import { buildTranslationAudioSet, hasTranslationAudioForEntry } from './translationAudioIndex';
import { gamePlugin } from '../../../games/registry';
import { voiceTakesOf } from '../../../voice/takeFormat';
import type { VoiceAvailabilityResult } from './types';

/**
 * Which voice lines of a mod can be played, keyed by `FORMID6:variant`.
 *
 * Thinner than the voice editor speaker/line lists: the dialogs editor only
 * needs playable keys plus TTS skip reasons. Speakers and inherited audio
 * are not resolved. A mod without any voice assets is not an error here.
 */
export const listVoiceAvailabilityForMod = async (
  db: Tx,
  modId: number,
  targetLang?: string,
): Promise<VoiceAvailabilityResult> => {
  const resolved = await resolveModVoiceContext(db, modId, targetLang);
  if (!resolved.ok) return resolved;

  const storedVersions = await loadVoiceSynthesisVersionMap(db, modId, resolved.targetLang);
  const storedSimilarities = await loadVoiceSimilarityMap(db, modId, resolved.targetLang);
  const mod = await loadImportedMod(db, modId);
  const translations = await loadVoiceTranslations(db, modId, mod.srcLang, resolved.targetLang);
  const sources = await loadVoiceSourcesDetailed(db, modId, mod.srcLang);
  const voice = gamePlugin(mod.game).voice;
  if (!voice) {
    return { ok: false, reason: 'plugin_missing', message: 'This game has no voice support' };
  }
  const translationAudio = buildTranslationAudioSet(
    resolved.ctx.localizeDir,
    voice,
    resolved.ctx.pluginPath,
  );
  const voiceRootRel = resolveVoiceRootRel(resolved.ctx.pluginRel);
  const effortTags = await loadActiveVoiceEffortTags(db, modId, mod.game);
  const soundTags = await soundTagsSwitchedOn(db, mod.game);
  const designedVoices = await loadActiveDesignedVoices(db, mod.game);
  const source: string[] = [];
  const translation: string[] = [];
  const stale: string[] = [];
  const skipReasons: Record<string, VoiceTtsSkipReason> = {};
  const similarities: Record<string, number> = {};

  for (const entry of discoverVoiceEntries(resolved.ctx, voiceTakesOf(voice))) {
    // Result keys stay `FORMID6:variant` (no origin): the dialogs editor builds them that way.
    const key = voiceTranslationMapKey(entry.lineKey, entry.variant);
    const mapKey = voiceTranslationMapKey(entry.lineKey, entry.variant, entry.originPlugin);
    source.push(key);
    const row = lookupVoiceTranslation(
      translations,
      entry.lineKey,
      entry.variant,
      entry.originPlugin,
    );
    const skipReason = resolveVoiceLineSkipReason(
      sources.get(mapKey)?.source ?? row?.source,
      row?.translation ?? '',
      row?.edid,
    );
    if (skipReason) skipReasons[key] = skipReason;

    if (!hasTranslationAudioForEntry(translationAudio, entry)) continue;

    translation.push(key);
    const score = lookupVoiceSimilarity(
      storedSimilarities,
      voiceSpeakerKey(entry, voiceRootRel),
      entry.lineKey,
      entry.variant,
      entry.originPlugin,
    );
    if (score != null) {
      const previous = similarities[key];
      similarities[key] = previous == null ? score : Math.min(previous, score);
    }

    if (!row) continue;
    const prepared = prepareVoiceTtsText({
      lineSource: row.source,
      translation: row.translation,
      speakerSource: row.source,
      edid: row.edid,
      effortTag: lookupVoiceEffortTag(
        effortTags,
        voiceSpeakerKey(entry, voiceRootRel),
        entry.lineKey,
        entry.variant,
        entry.originPlugin,
      ),
      soundTags,
      voice: designedVoiceStamp(designedVoices, voiceSpeakerKey(entry, voiceRootRel)),
    });
    if (prepared.action !== 'synthesize') continue;
    const payloadVersion = voiceTtsPayloadVersionFromPrepared(prepared, resolved.targetLang);
    const storedVersion = lookupVoiceSynthesisVersion(
      storedVersions,
      voiceSpeakerKey(entry, voiceRootRel),
      entry.lineKey,
      entry.variant,
      entry.originPlugin,
    );
    if (!isVoiceSynthesisCurrent(storedVersion, payloadVersion, true)) {
      stale.push(key);
    }
  }

  return {
    ok: true,
    targetLang: resolved.targetLang,
    source,
    translation,
    stale,
    skipReasons,
    similarities,
  };
};
