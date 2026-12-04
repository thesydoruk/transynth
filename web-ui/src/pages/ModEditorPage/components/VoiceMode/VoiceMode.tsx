import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { VoiceLinePreview } from '../../../../api';
import type { StatusFilterValue } from '../../statusFilter';
import type { CommitAdvance } from '../DialogsMode/components/DialogLineRow/DialogLineRow';
import type { VoiceLineHandlers } from './components/VoiceLinesView/VoiceLinesView';
import { VoiceNavigator } from './components/VoiceNavigator';
import { VoiceLinesView } from './components/VoiceLinesView';
import { useSpeakerDesignedVoice } from './components/DesignedVoicePanel';
import { MediaTab, useGameHasMedia, useModHasVideos } from './components/MediaTab';
import { VoiceTabs, type VoiceTab } from './components/VoiceTabs';
import {
  applyVoiceStatusMatch,
  selectVisibleVoiceLines,
  voiceLineCounts,
} from './filterVoiceLines';
import { useVoiceActions } from './hooks/useVoiceActions';
import { useVoiceData } from './hooks/useVoiceData';
import { useVoiceEffortChoice } from './hooks/useVoiceEffortChoice';
import { useVoiceKeyboard } from './hooks/useVoiceKeyboard';
import { useVoiceLineCursor } from './hooks/useVoiceLineCursor';
import { useVoiceLineSave } from './hooks/useVoiceLineSave';
import { useVoiceLineView } from './hooks/useVoiceLineView';
import { useVoiceNavigatorWidth } from './hooks/useVoiceNavigatorWidth';
import { useVoicePlayback } from './hooks/useVoicePlayback';
import { useSpeakerVoiceGenerate } from './hooks/useSpeakerVoiceGenerate';
import { useVoiceLiveEvents } from './hooks/useVoiceLiveEvents';
import { useVoiceMessages } from './hooks/useVoiceMessages';
import { useVoiceState } from './hooks/useVoiceState';
import { useVoiceStatusMatch } from './hooks/useVoiceStatusMatch';
import { VoiceResynthDialog } from '../../../../components/VoiceResynthDialog';
import { VoiceRegenerateModal } from './VoiceRegenerateModal';
import styles from './VoiceMode.module.scss';

export interface VoiceModeProps {
  modId: number;
  /** The mod's game: whether it has media to dub decides whether the second tab shows. */
  gameId: string;
  srcLang: string;
  targetLang: string;
  selectedStatuses: StatusFilterValue[];
  qaOnly: boolean;
}

/**
 * Voice editor in two tabs: the characters — speakers in a navigator beside
 * the dubbed lines of the selected one, mirroring {@link DialogsMode} — and
 * the media, the mod's cutscene videos and their dubs. The tabs show only for
 * a mod that has videos; any other mod gets the characters alone.
 */
export const VoiceMode = ({
  modId,
  gameId,
  srcLang,
  targetLang,
  selectedStatuses,
  qaOnly,
}: VoiceModeProps) => {
  const qc = useQueryClient();
  const state = useVoiceState();
  // The tabs show only when the mod has videos; otherwise the characters stand alone.
  const gameHasMedia = useGameHasMedia(gameId);
  const hasMedia = useModHasVideos(modId, targetLang, gameHasMedia) && gameHasMedia;
  const [tab, setTab] = useState<VoiceTab>('speakers');
  const activeTab: VoiceTab = hasMedia ? tab : 'speakers';
  const searchRef = useRef<HTMLInputElement>(null);
  const { width, isResizing, startResize } = useVoiceNavigatorWidth();
  const [resynthOpen, setResynthOpen] = useState(false);
  const [regenerateLine, setRegenerateLine] = useState<VoiceLinePreview | null>(null);

  const statusMatch = useVoiceStatusMatch({
    modId,
    srcLang,
    targetLang,
    selectedStatuses,
    qaOnly,
  });
  const data = useVoiceData({
    modId,
    speakerKey: state.speakerKey,
    search: state.search,
    srcLang,
    targetLang,
  });
  const statusLines = useMemo(
    () => applyVoiceStatusMatch(data.lines, statusMatch.allowedIds),
    [data.lines, statusMatch.allowedIds],
  );
  // A game that never tags lines has no such chip; do not leave its filter stuck on.
  const lineFilter =
    state.filter === 'effortTagged' && !data.effortTagsSupported ? 'all' : state.filter;
  const visibleLines = useMemo(
    () => selectVisibleVoiceLines(statusLines, lineFilter, state.find),
    [statusLines, lineFilter, state.find],
  );
  const lineCounts = useMemo(() => voiceLineCounts(statusLines), [statusLines]);
  const headerCounts = useMemo(
    () => ({
      dubbed: statusLines.filter((line) => line.hasTranslationAudio).length,
      total: statusLines.length,
      orphans: statusLines.filter((line) => line.isOrphanAudio).length,
    }),
    [statusLines],
  );
  const hiddenLineCount = statusLines.length - visibleLines.length;

  const playback = useVoicePlayback(modId);
  const speakerVoice = useSpeakerVoiceGenerate(modId, data.activeKey, srcLang, targetLang);
  const speakerName = data.activeSpeaker?.displayName ?? '';
  const designedVoice = useSpeakerDesignedVoice({
    modId,
    speakerKey: data.activeKey,
    speakerName,
    srcLang,
    targetLang,
    playback,
  });
  const live = useVoiceLiveEvents({ modId, srcLang, targetLang });
  const actions = useVoiceActions({
    modId,
    srcLang,
    targetLang,
    speakersQueryKey: data.speakersQueryKey,
    linesQueryKey: data.linesQueryKey,
    onGenerateSuccess: (line) => playback.handlePlay(line, 'translation'),
  });

  const effortChoice = useVoiceEffortChoice(modId, data);
  const lineView = useVoiceLineView(visibleLines);
  const cursor = useVoiceLineCursor(lineView.lineIds, lineView.lineById);
  const save = useVoiceLineSave({
    modId,
    linesQueryKey: data.linesQueryKey,
    speakersQueryKey: data.speakersQueryKey,
    srcLang,
    targetLang,
  });

  const commitLine = (line: VoiceLinePreview, text: string, advance: CommitAdvance) => {
    void save.saveLine(line, text);
    if (advance === 'next') cursor.step(1, true);
    else if (advance === 'nextTodo') cursor.goToNextTodo(true);
    else cursor.closeEditor();
  };

  const lineHandlers: VoiceLineHandlers = {
    focusedId: cursor.focusedId,
    editingId: cursor.editingId,
    pendingIds: save.pendingIds,
    onFocus: (line) => {
      if (line.stringId != null) cursor.focus(line.stringId);
    },
    onEdit: (line) => {
      if (line.stringId != null) cursor.edit(line.stringId);
    },
    onCancel: cursor.closeEditor,
    onCommit: commitLine,
    onClear: (line) => {
      void save.clearLine(line);
      cursor.closeEditor();
    },
  };

  useVoiceKeyboard({
    stepLine: (delta) => cursor.step(delta),
    goToNextTodo: () => cursor.goToNextTodo(),
    edit: () => cursor.edit(),
    playVoice: () => {
      if (cursor.focusedId === null) return;
      const line = lineView.lineById.get(cursor.focusedId);
      if (!line) return;
      void playback.handlePlay(
        line,
        line.ttsSkipReason || !line.hasTranslationAudio ? 'source' : 'translation',
      );
    },
    clearFocus: () => cursor.focus(null),
    isEditing: cursor.editingId !== null,
    disabled: activeTab === 'media',
  });

  useEffect(() => {
    if (data.visibleSpeakers.length === 0) return;
    if (
      !state.speakerKey ||
      !data.visibleSpeakers.some((speaker) => speaker.key === state.speakerKey)
    ) {
      state.setSpeakerKey(data.visibleSpeakers[0]!.key);
    }
  }, [state.speakerKey, state.setSpeakerKey, data.visibleSpeakers]);

  const stepSpeaker = (delta: number) => {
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

  const { panelError, emptyMessage } = useVoiceMessages(data, [
    playback.playError,
    actions.refError,
    actions.generateError,
    save.error,
    effortChoice.error,
  ]);

  const handleSetReference = (line: VoiceLinePreview) => {
    if (!data.activeSpeaker) return;
    actions.dismissRefError();
    actions.setReferenceMut.mutate({ speakerKey: data.activeSpeaker.key, line });
  };

  const handleGenerate = (line: VoiceLinePreview) => {
    actions.dismissGenerateError();
    actions.generateMut.mutate(line);
  };

  const tabs = hasMedia && <VoiceTabs active={activeTab} onChange={setTab} />;

  if (activeTab === 'media') {
    return (
      <div className={styles.shell}>
        {tabs}
        <MediaTab gameId={gameId} modId={modId} targetLang={targetLang} />
      </div>
    );
  }

  return (
    <div className={styles.shell}>
      {tabs}
      <div className={styles.root}>
        <div className={styles.navigatorPane} style={{ width }}>
          <VoiceNavigator
            speakers={data.visibleSpeakers}
            totalCount={data.speakers.length}
            activeKey={data.activeKey}
            search={state.search}
            onSearchChange={state.setSearch}
            onSelect={state.setSpeakerKey}
            onStepSpeaker={stepSpeaker}
            isLoading={data.speakersQuery.isLoading}
            searchRef={searchRef}
            synthesizingKeys={live.synthesizingSpeakers}
            flashedKeys={live.flashedSpeakers}
          />
        </div>

        <div
          role="separator"
          aria-orientation="vertical"
          className={`${styles.divider} ${isResizing ? styles.dividerActive : ''}`}
          onMouseDown={startResize}
        />

        <VoiceLinesView
          speakerName={speakerName}
          dubbed={headerCounts.dubbed}
          total={headerCounts.total}
          orphans={headerCounts.orphans}
          hasReference={Boolean(data.activeSpeaker?.referencePick)}
          lines={visibleLines}
          hiddenLineCount={hiddenLineCount}
          filter={lineFilter}
          onFilterChange={state.setFilter}
          counts={lineCounts}
          effort={effortChoice.effort}
          find={state.find}
          onFindChange={state.setFind}
          playingTrack={playback.playingTrack}
          loadingTrack={playback.loadingTrack}
          setReferencePending={actions.setReferenceMut.isPending}
          generatePending={actions.generateMut.isPending}
          regenerateLine={regenerateLine}
          error={panelError}
          onDismissError={() => {
            actions.dismissRefError();
            actions.dismissGenerateError();
            save.dismissError();
            effortChoice.dismissError();
          }}
          onPlay={playback.handlePlay}
          onSetReference={handleSetReference}
          onGenerate={handleGenerate}
          onRegenerate={setRegenerateLine}
          lineHandlers={lineHandlers}
          emptyMessage={emptyMessage}
          isLoadingLines={
            statusMatch.isLoading || (data.linesQuery.isLoading && data.lines.length === 0)
          }
          voiceJob={speakerVoice.job}
          voiceProgress={speakerVoice.pct}
          showVoiceProgress={speakerVoice.showBar}
          onVoiceMissing={speakerVoice.startMissing}
          onVoiceAll={speakerVoice.startAll}
          onVoiceLowSimilarity={() => setResynthOpen(true)}
          onVoiceStop={speakerVoice.stop}
          synthesizingLines={live.synthesizingLines}
          flashedLines={live.flashedLines}
          designedVoice={designedVoice.hasVoice}
          voicePanel={designedVoice.panel}
        />

        <VoiceResynthDialog
          open={resynthOpen}
          onClose={() => setResynthOpen(false)}
          modId={modId}
          srcLang={srcLang}
          targetLang={targetLang}
          speakerKey={data.activeKey}
          onStart={(params) => {
            speakerVoice.startLowSimilarity(params);
            setResynthOpen(false);
          }}
        />

        {regenerateLine && (
          <VoiceRegenerateModal
            modId={modId}
            line={regenerateLine}
            srcLang={srcLang}
            targetLang={targetLang}
            hasCurrentTranslation={Boolean(regenerateLine.hasTranslationAudio)}
            effortTagsSupported={data.effortTagsSupported}
            effortTagsActive={data.effortTagsActive}
            onClose={() => setRegenerateLine(null)}
            onCommitted={async () => {
              setRegenerateLine(null);
              await qc.invalidateQueries({ queryKey: data.speakersQueryKey });
              await qc.invalidateQueries({ queryKey: data.linesQueryKey });
            }}
          />
        )}
      </div>
    </div>
  );
};
