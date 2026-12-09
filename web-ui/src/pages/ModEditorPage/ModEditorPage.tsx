import { useState } from 'react';
import {
  toggleModAiTranslate,
  startModAiTranslateTm,
  stopModAiTranslate,
} from '../../modAiTranslateRunner';
import { toggleModAiVoice, stopModAiVoice } from '../../modAiVoiceRunner';
import { startModAiSkipDetect, stopModAiSkipDetect } from '../../modAiSkipDetectRunner';
import { toggleModAiGenderDetect, stopModAiGenderDetect } from '../../modAiGenderDetectRunner';
import { VoiceResynthDialog } from '../../components/VoiceResynthDialog';
import { useModVoiceMenuExtras } from './hooks/useModVoiceMenuExtras';
import { EditorToolbar } from './components/EditorToolbar';
import { DialogsMode } from './components/DialogsMode';
import { VoiceMode } from './components/VoiceMode';
import { ModEditorStringsBody } from './components/ModEditorStringsBody';
import { ModEditorModals } from './components/ModEditorModals';
import { ContextMenu } from './components/ContextMenu';
import { ShortcutsOverlay } from './components/ShortcutsOverlay';
import { EditorStatusBar } from './components/EditorStatusBar';
import { clampEditorPageMode, useEditorCapabilities } from './editorCapabilities';
import { useModEditorPage } from './hooks/useModEditorPage';
import { formatModDisplayName } from '../ModsPage/modVersions';
import styles from './ModEditorPage.module.scss';

/**
 * Top-level page component for the mod-editor view.
 * State and handlers live in {@link useModEditorPage}; layout is delegated to sub-components.
 */
export const ModEditorPage = () => {
  const {
    modId,
    gameId,
    modals,
    filter,
    editorQueries,
    selection,
    row,
    saveMutation,
    clearSameAsSourceMut,
    saveIndicator,
    aiVerify,
    aiJobs,
    applyImported,
    batchTranslate,
    contextMenu,
  } = useModEditorPage();

  const [resynthOpen, setResynthOpen] = useState(false);
  const { mod, strings, stats, sigs, suggestions, qaIssues, history, isLoading } = editorQueries;
  const modVoiceMenu = useModVoiceMenuExtras(
    modId,
    filter.srcLang,
    filter.targetLang,
    mod?.game ?? gameId ?? '',
  );
  const total = strings?.total ?? 0;
  const capabilities = useEditorCapabilities(mod?.game ?? gameId);
  const pageMode = clampEditorPageMode(filter.pageMode, capabilities);

  return (
    <div className={styles.root}>
      <EditorToolbar
        modName={mod ? formatModDisplayName(mod) : undefined}
        srcLang={filter.srcLang}
        targetLang={filter.targetLang}
        availLangs={editorQueries.availLangs}
        selectedStatuses={filter.selectedStatuses}
        qaOnly={filter.qaOnly}
        stats={stats}
        selectedCount={selection.selectedCount}
        translateProgress={batchTranslate.translateProgress}
        clearSameAsSource={{
          isPending: clearSameAsSourceMut.isPending,
          isSuccess: clearSameAsSourceMut.isSuccess,
          cleared: clearSameAsSourceMut.data?.cleared ?? 0,
        }}
        gameId={gameId}
        modId={modId}
        hasInnrSignature={!!sigs?.some((s) => s.signature === 'INNR')}
        capabilities={capabilities}
        aiJobs={aiJobs}
        onSrcLangChange={(l) => {
          filter.setSrcLang(l);
          selection.clearSelection();
        }}
        onTargetLangChange={(l) => {
          filter.setTargetLang(l);
          selection.clearSelection();
        }}
        onSelectedStatusesChange={(next) => {
          filter.setSelectedStatuses(next);
          selection.clearSelection();
        }}
        onQaOnlyChange={(qaOnly) => {
          filter.setQaOnly(qaOnly);
          selection.clearSelection();
        }}
        onClearSameAsSource={() => clearSameAsSourceMut.mutate()}
        onSearchReplace={() => modals.setShowSearchReplace(true)}
        onApplyTranslationFromMod={() => modals.setShowApplyTranslationFromMod(true)}
        applyImportedRunning={applyImported.isRunning}
        onShortcuts={() => modals.setShowShortcuts((v) => !v)}
        onBatchTranslate={batchTranslate.handleBatchTranslate}
        pageMode={pageMode}
        onPageModeChange={filter.setPageMode}
        onTranslateTm={() => startModAiTranslateTm(modId, filter.srcLang, filter.targetLang)}
        onTranslateLlm={() =>
          toggleModAiTranslate(modId, filter.srcLang, filter.targetLang, aiJobs.translate)
        }
        onTranslateStop={() => void stopModAiTranslate(modId, aiJobs.translate)}
        onAiVerify={() => modals.setShowAiVerify(true)}
        onSkipDetectHeuristic={() =>
          void startModAiSkipDetect(modId, filter.srcLang, false, aiJobs.skipDetect)
        }
        onSkipDetectWithLlm={() =>
          void startModAiSkipDetect(modId, filter.srcLang, true, aiJobs.skipDetect)
        }
        onSkipDetectStop={() => void stopModAiSkipDetect(modId, aiJobs.skipDetect.jobId)}
        onGenderDetect={() => toggleModAiGenderDetect(modId, filter.srcLang, aiJobs.genderDetect)}
        onGenderDetectStop={() => void stopModAiGenderDetect(modId, aiJobs.genderDetect.jobId)}
        onAiVoiceMissing={() =>
          toggleModAiVoice(modId, filter.srcLang, filter.targetLang, aiJobs.voice, 'missing')
        }
        onAiVoiceAll={() =>
          toggleModAiVoice(modId, filter.srcLang, filter.targetLang, aiJobs.voice, 'all')
        }
        onAiVoiceLowSimilarity={() => setResynthOpen(true)}
        aiVoiceMenuExtras={modVoiceMenu}
        onAiVoiceStop={() => void stopModAiVoice(modId, aiJobs.voice.jobId)}
      />
      <VoiceResynthDialog
        open={resynthOpen}
        onClose={() => setResynthOpen(false)}
        modId={modId}
        srcLang={filter.srcLang}
        targetLang={filter.targetLang}
        onStart={(params) => {
          toggleModAiVoice(
            modId,
            filter.srcLang,
            filter.targetLang,
            aiJobs.voice,
            'low-similarity',
            undefined,
            params,
          );
          setResynthOpen(false);
        }}
      />

      {pageMode === 'dialogs' ? (
        <DialogsMode modId={modId} srcLang={filter.srcLang} targetLang={filter.targetLang} />
      ) : pageMode === 'voice' ? (
        <VoiceMode
          modId={modId}
          gameId={capabilities.gameId}
          srcLang={filter.srcLang}
          targetLang={filter.targetLang}
          selectedStatuses={filter.selectedStatuses}
          qaOnly={filter.qaOnly}
        />
      ) : (
        <ModEditorStringsBody
          modId={modId}
          sigCounts={editorQueries.sigCounts}
          signature={filter.signature}
          onSignatureChange={(sig) => {
            filter.setSignature(sig);
            selection.clearSelection();
          }}
          stringsTotal={strings?.total}
          selectedStatusesLength={filter.selectedStatuses.length}
          statsTotal={stats?.total}
          centerColRef={row.centerColRef}
          rows={strings?.rows ?? []}
          total={total}
          isLoading={isLoading}
          isRowSelected={selection.isRowSelected}
          allSelected={selection.allSelected}
          someSelected={selection.someSelected}
          hasNextPage={!!editorQueries.hasNextPage}
          isFetchingNextPage={editorQueries.isFetchingNextPage}
          onLoadMore={() => editorQueries.fetchNextPage()}
          activeRow={row.activeRow}
          focusedRow={row.focusedRow}
          srcLang={filter.srcLang}
          targetLang={filter.targetLang}
          sortCol={filter.sortCol}
          sortDir={filter.sortDir}
          columnFilters={filter.columnFilters}
          capabilities={capabilities}
          detailPanelHeight={row.detailPanelHeight}
          isResizing={row.isResizing}
          startDetailPanelResize={row.startDetailPanelResize}
          draftTranslation={row.draftTranslation}
          activeTab={row.activeTab}
          saveIndicator={saveIndicator}
          savePending={saveMutation.isPending}
          activeMaxLength={editorQueries.activeMaxLength}
          suggestions={suggestions ?? []}
          qaIssues={qaIssues ?? []}
          history={history ?? []}
          translAreaRef={row.translAreaRef}
          onRowSelect={row.handleRowSelect}
          onRowOpen={row.handleRowOpen}
          onToggleRow={selection.toggleRow}
          onToggleAll={selection.toggleAll}
          onSort={filter.handleSort}
          onColumnFilterChange={filter.handleColumnFilterChange}
          onContextMenu={contextMenu.handleContextMenu}
          onOpenRowActions={contextMenu.openContextMenuAt}
          onRowClose={row.handleRowClose}
          onClear={row.handleClear}
          onDraftChange={row.setDraftTranslation}
          onSave={row.handleSave}
          onCopySource={row.handleCopySource}
          onTabChange={row.setActiveTab}
          onOpenBookEditor={() => modals.setShowBookEditor(true)}
        />
      )}

      <ModEditorModals
        modId={modId}
        gameId={gameId}
        srcLang={filter.srcLang}
        targetLang={filter.targetLang}
        activeRow={row.activeRow}
        draftTranslation={row.draftTranslation}
        stringsRows={strings?.rows}
        refetchStats={editorQueries.refetchStats}
        aiVerify={aiVerify}
        applyImported={applyImported}
        showSearchReplace={modals.showSearchReplace}
        showApplyTranslationFromMod={modals.showApplyTranslationFromMod}
        showAiVerify={modals.showAiVerify}
        showBookEditor={modals.showBookEditor}
        onCloseSearchReplace={() => modals.setShowSearchReplace(false)}
        onCloseApplyTranslationFromMod={() => modals.setShowApplyTranslationFromMod(false)}
        onCloseAiVerify={() => modals.setShowAiVerify(false)}
        onCloseBookEditor={() => modals.setShowBookEditor(false)}
        onDraftChange={row.setDraftTranslation}
        onRowOpen={row.handleRowOpen}
      />

      {modals.showShortcuts && <ShortcutsOverlay onClose={() => modals.setShowShortcuts(false)} />}

      {contextMenu.ctxMenu && (
        <ContextMenu
          anchor={contextMenu.ctxMenu}
          targetCount={contextMenu.ctxTargetCount}
          multiTarget={contextMenu.ctxMultiTarget}
          onClose={() => contextMenu.setCtxMenu(null)}
          onClear={contextMenu.ctxClear}
          onCopySource={contextMenu.ctxCopySource}
          onTextTransform={contextMenu.applyTextTransform}
          onBatchTranslate={batchTranslate.handleBatchTranslate}
          onBatchApplyTm={batchTranslate.handleBatchApplyTm}
          onRowTranslate={batchTranslate.handleRowTranslate}
          onMarkReference={contextMenu.ctxMarkReference}
          onSetSkip={contextMenu.ctxSetSkip}
          onSetStatus={contextMenu.ctxSetStatus}
        />
      )}

      <EditorStatusBar
        selectedCount={selection.selectedCount}
        activeRow={row.focusedRow ?? row.activeRow}
        stats={stats}
        capabilities={capabilities}
      />
    </div>
  );
};
