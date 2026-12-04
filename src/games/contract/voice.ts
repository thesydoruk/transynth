import type { Tx } from '../../db';
import type { GameId } from '../../types';
import type { VoiceTtsMarkupStyle } from '../../voice/prepareVoiceTtsText';
import type { VoiceFileEntry } from '../../voice/discoverVoiceFiles';
import type { TtsReferenceMode } from '../../voice/voiceToolPaths';
import type { TtsSynthesisParams } from '../../tts/ttsClient';
import type { VoiceLineCatalog, VoiceLineCatalogError } from '../../voice/lineCatalog';
import type { VoiceGenerateLineResult } from '../../web/voice/preview/types';
import type { VoiceResynthParams } from '../../voice/voiceResynth';
import type { VoiceTakeFormat, VoiceTakeSidecar } from '../../voice/takeFormat/types';
import type { EffortTag } from '../../voice/vocalEffort';

/**
 * Which lines a mod-wide voice job touches:
 * - `missing` — absent or stale takes
 * - `all` — every synthesizable line
 * - `low-similarity` — stamped takes whose clone score is below the job's threshold
 */
export type VoiceJobScope = 'all' | 'missing' | 'low-similarity';

/** Everything a mod-wide voice job needs, already resolved from the job options. */
export type VoiceLocalizeRequest = {
  modId: number;
  /** The mod's game id, for the few tools that still need it (FaceFX, lip-sync). */
  game: GameId;
  /** Root of the mod's extracted upload. */
  extractDir: string;
  /** Absolute path of the import anchor, when the caller knows it. */
  pluginPath?: string;
  srcLang: string;
  tgtLang: string;
  ttsBaseUrl: string;
  synthesis: TtsSynthesisParams;
  referenceMode: TtsReferenceMode;
  scope: VoiceJobScope;
  force: boolean;
  dryRun: boolean;
  /** Set for `low-similarity`: which takes qualify and how their replacement is judged. */
  resynth?: VoiceResynthParams;
  limit?: number;
  /** Restrict synthesis to these `FORMID6:variant` keys. */
  onlyKeys?: ReadonlySet<string>;
  /** Restrict synthesis to one speaker folder. */
  speakerKey?: string;
  shouldCancel?: () => boolean;
  signal?: AbortSignal;
  /** Called once per line eligible for synthesis, to drive the progress bar. */
  onEligibleStep?: () => void;
};

/** Where a mod-wide job records its results — appended to in place. */
export type VoiceLocalizeSink = {
  written: string[];
  skipped: string[];
  warnings: string[];
};

/** Which takes of a mod to list, and in which language pair. */
export type VoiceTakeQuery = {
  modId: number;
  /** Root of the mod's extracted upload. */
  extractDir: string;
  /** Absolute path of the import anchor, when the caller knows it. */
  pluginPath?: string;
  srcLang: string;
  targetLang: string;
  /** Restrict to one speaker. */
  speakerKey?: string;
};

/** One source take with the text that would be spoken over it. */
export type VoiceTake = {
  entry: VoiceFileEntry;
  speakerKey: string;
  /** Where the localized take goes, relative to the localize directory. */
  destRelPath: string;
  source: string;
  translation: string;
  /**
   * Transcript of the reference clip when it is not `source` — a patch dubbing
   * a line against its master's take. Version stamps are built on it, so every
   * path that stamps a take must use it.
   */
  speakerSource?: string;
};

/** Inputs shared by the single-line synthesis entry points. */
export type VoiceLineRequest = {
  modId: number;
  /** Absolute path of the import anchor. */
  pluginPath: string;
  /** Package directory the anchor sits in. */
  packageDir: string;
  /** `_localize_{hash}/{lang}/` for this mod and target language. */
  localizeDir: string;
  lineKey: string;
  variant: number;
  srcLang: string;
  tgtLang: string;
  speakerKey?: string;
  /** Plugin that owns the line, when the game has such a notion and the caller knows it. */
  originPlugin?: string | null;
};

/** A preview take built in memory, before it is written into a review session. */
export type VoiceLinePreviewBuild =
  | { ok: false; reason: string; message: string }
  | {
      ok: true;
      /** Path of the localized take, relative to the localize directory. */
      destRelPath: string;
      payloadVersion: string;
      /** File kind of `audio`; anything but `wav` is converted for the browser. */
      artifact: 'wav' | 'fuz' | 'wem';
      audio: Buffer;
      /** Files that go beside the take when it is kept, e.g. its lip animation. */
      sidecars?: VoiceTakeSidecar[];
      speakerKey?: string;
      voiceSimilarity: number | null;
    };

/** Where an imported mod's files ended up, for locating its source audio. */
export type SourceTakeLocation = {
  /** Root the mod archive was extracted to. */
  extractDir: string;
  /** Absolute path of the mod's main plugin/data file, when it has one. */
  pluginPath: string;
};

/**
 * How one game stores, names, and synthesizes spoken lines.
 *
 * Games differ in every part of this: the file a take is stored as, the folder
 * layout that maps a take to a speaker, how source text is cleaned up before
 * TTS, and whether the engine wants a lip-sync file next to the audio. A game
 * with no voice support simply leaves `voice` unset on its plugin.
 */
export type VoiceReindexRequest = {
  modId: number;
  pluginPath: string;
  /** Re-read take rows and speakers from the pack. Default true. */
  rebuild?: boolean;
  /** Listen to the takes still without a line. Default true. */
  matchByAudio?: boolean;
  /** Progress of the listening pass, which is the slow half. */
  onProgress?: (done: number, total: number) => void;
};

export type VoiceReindexResult = {
  /** Take rows the pack now has. */
  takes: number;
  speakers: number;
  /** Takes that had no line before this ran. */
  unmatched: number;
  /** Of those, the ones that came away with a line. */
  matched: number;
  transcribed: number;
};

/**
 * What a game's own data says about how one voiced line is delivered — the
 * hints vocal-effort tagging reads next to the take itself.
 */
export type VoiceLineDirection = {
  /**
   * The line belongs to ordinary talk (a greeting, an idle remark, a scene),
   * not to combat or alarm. A speaker's calm voice is measured on these lines.
   */
  calmTopic: boolean;
  /** What the script told the voice actor about the line, when it said anything. */
  actorNote: string | null;
};

export type GameVoiceAdapter = {
  /** Extension of a localized take on disk, e.g. `.fuz`, `.wem` or `.wav`. */
  readonly sourceExtension: string;

  /**
   * How takes are stored, for games that keep them in a
   * `Sound/Voice/<plugin>/<speaker>/` tree. The shared Creation Engine voice
   * code reads this instead of asking which game it is: file naming, the files
   * that travel with a take, and how one is built all come from here. Other
   * games leave it out.
   */
  readonly takes?: VoiceTakeFormat;

  /**
   * The game's takes can be cloned from designed voices (`src/voice/designed`):
   * its synthesis paths stamp a take with its speaker's voice and pick the
   * converted clip as reference. Without it the setting does not apply to the game.
   */
  readonly designedVoices?: boolean;

  /** TTS text-prep rules — how `*…*` and friends are treated before synthesis. */
  readonly markupStyle: VoiceTtsMarkupStyle;

  /**
   * Does this normalized (lowercase, forward-slash) package-relative path sit
   * inside the game's voice folder? Decides what a full-mod export overlays
   * with localized audio.
   */
  isLocalizedVoicePath(normalizedRelPath: string): boolean;

  /**
   * Map a localized clip's path (relative to the localize tree) to its voice
   * key — `<origin>/FORMID6:variant` for games whose takes have an owning
   * plugin, `FORMID6:variant` otherwise — or null
   * when the file is not a voice take.
   *
   * A game whose file names do not carry the line (Starfield names a take by a
   * WEM id) cannot answer from the path alone and returns null here; callers
   * that know the mod ask `takes.voiceKeyResolver(pluginPath)` instead
   * (`voiceTakeKeyResolver` picks between the two).
   */
  voiceKeyFromRelPath(relPath: string): string | null;

  /** Where a localized take is written, relative to the localize directory. */
  localizedTakeRelPath(entry: VoiceFileEntry): string;

  /**
   * The mod's own source-language takes, as they sit on disk after import.
   *
   * Where they sit is entirely the game's business: a Creation Engine mod
   * keeps `.fuz` (or `.wem`) under `sound/voice/<plugin>/`, Disco ships loose `.wav`
   * under a per-language folder, and the next engine will do something else
   * again. Both halves of the extracted mod are handed over so an adapter can
   * use whichever it needs.
   */
  discoverSourceTakes(paths: SourceTakeLocation): VoiceFileEntry[];

  /**
   * Every source take in the mod, paired with the reviewed text of its line.
   *
   * Used by the reuse pass, which copies an existing synthesized take into a
   * new mod version when the spoken line and the source audio are unchanged.
   */
  listTakes(db: Tx, request: VoiceTakeQuery): Promise<VoiceTake[]>;

  /**
   * Keys whose localized clips may be packed into an export — the lines TTS
   * would actually synthesize, so leftovers and skipped vocalizations stay out.
   */
  loadExportableKeys(
    db: Tx,
    request: {
      modId: number;
      pluginPath: string;
      srcLang: string;
      targetLang: string;
      extractRoot?: string | null;
    },
  ): Promise<Set<string>>;

  /** How many lines a mod-wide job would synthesize, for the progress total. */
  countLocalizeWork(db: Tx, request: VoiceLocalizeRequest): Promise<number>;

  /** Run a mod-wide voice job, appending results to `sink`. */
  localize(db: Tx, request: VoiceLocalizeRequest, sink: VoiceLocalizeSink): Promise<void>;

  /** Synthesize one line and write it into the localize directory. */
  synthesizeLine(db: Tx, request: VoiceLineRequest): Promise<VoiceGenerateLineResult>;

  /**
   * Synthesize one line in memory for the regeneration review flow. `effortTag`,
   * when given, replaces the line's stored vocal-effort tag (null: no tag), so a
   * person can hear the line both ways; a game that never tags lines ignores it.
   */
  buildLinePreview(
    db: Tx,
    request: Omit<VoiceLineRequest, 'localizeDir'> & {
      referenceMode: TtsReferenceMode;
      effortTag?: EffortTag | null;
    },
  ): Promise<VoiceLinePreviewBuild>;

  /**
   * Locate one source take on disk so the editor can play the original — the
   * mod's own file, or the master's take for a line the mod only overrides.
   */
  findLineEntry(
    db: Tx,
    request: {
      modId: number;
      pluginPath: string;
      lineKey: string;
      variant: number;
      speakerKey?: string;
      originPlugin?: string | null;
      srcLang?: string;
      targetLang?: string;
    },
  ): Promise<VoiceFileEntry | null>;

  /**
   * Build the catalog behind the editor's voice tab: every take with its
   * source text, translation, speaker, and synthesis state.
   */
  loadLineCatalog(
    db: Tx,
    request: { modId: number; pluginPath: string; srcLang: string; targetLang: string },
  ): Promise<VoiceLineCatalog | VoiceLineCatalogError>;

  /**
   * How each voiced line of a plugin is delivered, as far as the game's data
   * says: keyed like the voice text maps, `<origin>/FORMID6:variant` for games
   * whose takes have an owning plugin and `FORMID6:variant` otherwise. A line
   * the data says nothing about is absent. Games that record no such thing
   * leave this out, and their lines are never tagged for vocal effort.
   */
  loadLineDirections?(pluginPath: string): Map<string, VoiceLineDirection>;

  /**
   * The adapter sends an S2 sound tag where a line's text marks a sound
   * (`voice/soundTags.ts`) once the game has them switched on. Games that leave
   * this out are offered no such switch.
   */
  soundTags?: true;

  /**
   * Re-derive an imported mod's take index from the pack on disk: which files
   * are takes at all, who speaks them, and which line each one carries.
   *
   * Maintenance only — import does this itself, and nothing in the editor calls
   * it. A game implements it when that mapping is *inferred* rather than
   * declared in the files, so a mod imported under older rules can be corrected
   * in place instead of re-imported. A game whose takes name their own line has
   * nothing to re-derive and leaves this out.
   */
  reindexTakes?(db: Tx, request: VoiceReindexRequest): Promise<VoiceReindexResult>;
};
