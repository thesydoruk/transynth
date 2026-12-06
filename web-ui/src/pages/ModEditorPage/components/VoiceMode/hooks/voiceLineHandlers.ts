import type { VoiceLinePreview } from '../../../../../api';
import type { CommitAdvance } from '../../DialogsMode/components/DialogLineRow/DialogLineRow';
import type { VoiceLineHandlers } from '../components/VoiceLinesView/VoiceLinesView';
import type { useVoiceLineCursor } from './useVoiceLineCursor';
import type { useVoiceLineSave } from './useVoiceLineSave';

/** What a line row does with the cursor and the save: focus, edit, commit, clear. */
export const voiceLineHandlers = (
  cursor: ReturnType<typeof useVoiceLineCursor>,
  save: ReturnType<typeof useVoiceLineSave>,
): VoiceLineHandlers => ({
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
  onCommit: (line: VoiceLinePreview, text: string, advance: CommitAdvance) => {
    void save.saveLine(line, text);
    if (advance === 'next') cursor.step(1, true);
    else if (advance === 'nextTodo') cursor.goToNextTodo(true);
    else cursor.closeEditor();
  },
  onClear: (line) => {
    void save.clearLine(line);
    cursor.closeEditor();
  },
});
