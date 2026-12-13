/**
 * Mod-wide voice synthesis for a Creation Engine title.
 *
 * Walks every source take in the mod's packages — its own, and the masters'
 * takes it borrows for lines it overrides with a different translation —
 * pairs each with the reviewed translation of its INFO line, and writes a
 * localized take (with its lip-sync) into the localize tree. A take whose
 * payload has not changed since the last run is skipped unless the job forces
 * it.
 */
import type { Tx } from '../../../db';
import { resolveImportPackages, toDiskPath } from '../../../modImport';
import {
  designedVoiceStamp,
  lacksDesignedVoice,
  loadActiveDesignedVoices,
} from '../../../voice/designed/activeDesignedVoices';
import { voiceTranslationMapKey } from '../../../voice/loadVoiceTranslations';
import { localizeVoicePackage } from './localizeVoicePackage';
import { canSynthesizeVoiceLine, prepareVoiceTtsText } from '../../../voice/prepareVoiceTtsText';
import { voiceSpeakerKey } from '../../../voice/speakerReference';
import type { VoiceTakeFormat } from '../../../voice/takeFormat';
import { listTakesOnDisk } from '../../../voice/takesOnDisk';
import {
  loadVoiceSynthesisVersionMap,
  lookupVoiceSynthesisVersion,
} from '../../../voice/voiceSynthesisState';
import {
  loadActiveVoiceEffortTags,
  lookupVoiceEffortTag,
  soundTagsSwitchedOn,
} from '../../../voice/voiceEffortTags';
import { voiceTtsPayloadVersionFromPrepared } from '../../../voice/voiceTtsPayloadVersion';
import { loadVoiceResynthContext, voiceTakeNeedsWork } from '../../../voice/voiceResynth';
import { loadVoiceWorkList } from '../../../voice/voiceWorkList';
import type { VoiceLocalizeRequest, VoiceLocalizeSink } from '../../contract';

export const countCreationEngineVoiceWork = async (
  db: Tx,
  request: VoiceLocalizeRequest,
  takes: VoiceTakeFormat,
): Promise<number> => {
  const { modId, extractDir, pluginPath, srcLang, tgtLang, scope, onlyKeys } = request;
  const packages = resolveImportPackages(extractDir, tgtLang, pluginPath);
  const storedVersions = await loadVoiceSynthesisVersionMap(db, modId, tgtLang);
  const resynth = request.resynth
    ? await loadVoiceResynthContext(db, modId, tgtLang, request.resynth)
    : undefined;
  const forceAll = scope === 'all';
  const speakerFilter = request.speakerKey?.trim() || '';
  const effortTags = await loadActiveVoiceEffortTags(db, modId, request.game);
  const soundTags = await soundTagsSwitchedOn(db, request.game);
  const designedVoices = await loadActiveDesignedVoices(db, request.game);
  let total = 0;

  for (const pkg of packages) {
    const work = await loadVoiceWorkList(db, {
      modId,
      packageDir: pkg.packageDir,
      pluginPath: pkg.pluginPath,
      srcLang,
      tgtLang,
      takes,
    });
    // One listing per folder, not a disk call per take (`takesOnDisk`).
    const onDisk = await listTakesOnDisk(
      work.items.map(({ entry }) => toDiskPath(pkg.localizeDir, takes.localizedRelPath(entry))),
    );

    for (const { entry, row, referenceSource } of work.items) {
      if (
        onlyKeys &&
        !onlyKeys.has(voiceTranslationMapKey(entry.lineKey, entry.variant, entry.originPlugin))
      ) {
        continue;
      }
      if (speakerFilter && voiceSpeakerKey(entry, work.voiceRootRel) !== speakerFilter) continue;
      if (!canSynthesizeVoiceLine(row.source, row.translation, row.edid)) continue;

      const speakerKey = voiceSpeakerKey(entry, work.voiceRootRel);
      // The job leaves such lines (`localizeVoicePackage`), so they are not its work.
      if (lacksDesignedVoice(designedVoices, speakerKey)) continue;
      const prepared = prepareVoiceTtsText({
        lineSource: row.source,
        translation: row.translation,
        speakerSource: referenceSource ?? row.source,
        edid: row.edid,
        effortTag: lookupVoiceEffortTag(
          effortTags,
          speakerKey,
          entry.lineKey,
          entry.variant,
          entry.originPlugin,
        ),
        soundTags,
        voice: designedVoiceStamp(designedVoices, speakerKey),
      });
      if (prepared.action !== 'synthesize') continue;

      const takeDest = toDiskPath(pkg.localizeDir, takes.localizedRelPath(entry));
      const due = voiceTakeNeedsWork({
        force: forceAll,
        resynth,
        speakerKey,
        lineKey: entry.lineKey,
        variant: entry.variant,
        origin: entry.originPlugin,
        storedVersion: lookupVoiceSynthesisVersion(
          storedVersions,
          speakerKey,
          entry.lineKey,
          entry.variant,
          entry.originPlugin,
        ),
        payloadVersion: voiceTtsPayloadVersionFromPrepared(prepared, tgtLang),
        fileExists: onDisk.has(takeDest, takes.sidecarExtensions),
      });
      if (!due) continue;
      total += 1;
    }
  }
  return total;
};

export const localizeCreationEngineVoice = async (
  db: Tx,
  request: VoiceLocalizeRequest,
  sink: VoiceLocalizeSink,
  takes: VoiceTakeFormat,
): Promise<void> => {
  const packages = resolveImportPackages(request.extractDir, request.tgtLang, request.pluginPath);

  for (const pkg of packages) {
    if (request.shouldCancel?.()) break;
    await localizeVoicePackage(
      db,
      request.modId,
      pkg,
      request.srcLang,
      request.tgtLang,
      {
        game: request.game,
        takes,
        ttsBaseUrl: request.ttsBaseUrl,
        dryRun: request.dryRun,
        force: request.force,
        scope: request.scope,
        referenceMode: request.referenceMode,
        synthesis: request.synthesis,
        resynth: request.resynth,
        onlyKeys: request.onlyKeys,
        speakerKey: request.speakerKey,
        limit: request.limit,
        shouldCancel: request.shouldCancel,
        signal: request.signal,
        onEligibleStep: request.onEligibleStep,
      },
      sink.written,
      sink.skipped,
      sink.warnings,
    );
  }
};
