import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useVoiceNavigatorWidth } from '../../hooks/useVoiceNavigatorWidth';
import shell from '../../VoiceMode.module.scss';
import lv from '../VoiceLinesView/VoiceLinesView.module.scss';
import { MediaNavigator } from './MediaNavigator';
import { MediaPhraseRow } from './MediaPhraseRow';
import { MediaPhrasesHeader } from './MediaPhrasesHeader';
import { MediaVideoPreview } from './MediaVideoPreview';
import { useMediaPhrases } from './useMediaPhrases';
import { useMediaTab } from './useMediaTab';
import s from './MediaTab.module.scss';

export interface MediaTabProps {
  gameId: string;
  modId: number;
  targetLang: string;
}

/**
 * The mod's cutscene videos in the layout of the characters tab: the videos
 * in a navigator on the left, the phrases of the picked one on the right —
 * each with its players, its take and an inline-editable translation.
 */
export const MediaTab = ({ gameId, modId, targetLang }: MediaTabProps) => {
  const { t } = useTranslation();
  const tab = useMediaTab(modId, targetLang);
  const asset = tab.selected;
  const phrases = useMediaPhrases({
    modId,
    asset,
    segments: tab.segments,
    segmentsKey: tab.segmentsKey,
    targetLang,
  });
  const { width, isResizing, startResize } = useVoiceNavigatorWidth();
  const [videoOpen, setVideoOpen] = useState(false);

  if (!tab.isLoading && tab.assets.length === 0) {
    return (
      <div className={s.emptyWrap}>
        {tab.error && <p className={lv.error}>{tab.error}</p>}
        <section className={s.emptyPanel}>
          <h2 className={s.emptyTitle}>{t('video.empty.title')}</h2>
          <p className={s.hint}>{t('video.empty.body')}</p>
          <pre className={s.code}>{t('video.empty.config')}</pre>
        </section>
      </div>
    );
  }

  const error = tab.error ?? phrases.error;
  const hasSpeech = asset != null && !['registered', 'uploaded'].includes(asset.status);
  const canDub = asset != null && tab.canDub(asset).ok;

  return (
    <div className={shell.root}>
      <div className={shell.navigatorPane} style={{ width }}>
        <MediaNavigator
          videos={tab.visible}
          totalCount={tab.assets.length}
          activeId={asset?.id ?? null}
          search={tab.search}
          onSearchChange={tab.setSearch}
          onSelect={tab.select}
          onStep={tab.stepVideo}
          isLoading={tab.isLoading}
        />
      </div>

      <div
        role="separator"
        aria-orientation="vertical"
        className={`${shell.divider} ${isResizing ? shell.dividerActive : ''}`}
        onMouseDown={startResize}
      />

      <section className={lv.panel}>
        {!asset ? (
          <p className={lv.placeholder}>
            {tab.isLoading ? t('common.loading') : t('video.phrases.select')}
          </p>
        ) : (
          <>
            <MediaPhrasesHeader
              gameId={gameId}
              modId={modId}
              asset={asset}
              tab={tab}
              phrases={phrases}
              onOpenVideo={() => {
                phrases.stopAudio();
                setVideoOpen(true);
              }}
            />
            {error && (
              <p
                className={lv.error}
                role="alert"
                onClick={() => {
                  tab.clearError();
                  phrases.dismissError();
                }}
              >
                {error}
              </p>
            )}
            <div className={lv.stream}>
              {tab.segmentsLoading ? (
                <p className={lv.placeholder}>{t('common.loading')}</p>
              ) : tab.segments.length === 0 ? (
                <p className={lv.placeholder}>{t('video.segments.empty')}</p>
              ) : phrases.visible.length === 0 ? (
                <p className={lv.placeholder}>{t('video.phrases.noMatch')}</p>
              ) : (
                phrases.visible.map((seg) => {
                  const id = seg.string_id;
                  return (
                    <div key={seg.id} className={s.phraseSlot}>
                      <MediaPhraseRow
                        seg={seg}
                        hasSpeech={hasSpeech}
                        focused={id != null && phrases.cursor.focusedId === id}
                        editing={id != null && phrases.cursor.editingId === id}
                        saving={id != null && phrases.pendingIds.has(id)}
                        canDub={canDub}
                        playingTrack={phrases.playingTrack}
                        loadingTrack={phrases.loadingTrack}
                        onPlay={phrases.playPhrase}
                        onFocus={() => id != null && phrases.cursor.focus(id)}
                        onEdit={() => id != null && phrases.cursor.edit(id)}
                        onCancel={phrases.cursor.closeEditor}
                        onCommit={(text, advance) => phrases.commit(seg, text, advance)}
                        onClear={() => {
                          phrases.clear(seg);
                          phrases.cursor.closeEditor();
                        }}
                        onDub={() => tab.dub(asset.id, `segment:${seg.idx}`)}
                      />
                    </div>
                  );
                })
              )}
            </div>
            <footer className={lv.hints}>{t('video.phrases.hotkeyHint')}</footer>
          </>
        )}
      </section>

      {videoOpen && asset && (
        <MediaVideoPreview modId={modId} asset={asset} onClose={() => setVideoOpen(false)} />
      )}
    </div>
  );
};
