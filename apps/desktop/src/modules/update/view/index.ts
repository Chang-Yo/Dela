import { defineView } from '../../../../../../host/module';
import { startUpdateMirror } from './update';
export { onUpdateEvent, updateClient } from './client';
export { DemoMedia, ReleaseNotesDialog } from './ReleaseNotesDialog';
export { highlights as releaseDemos } from './notes';
export { UpdateBadge } from './UpdateBadge';
export { UpdateControl } from './UpdateControl';
export { UpdatePrompt } from './UpdatePrompt';
export { runUpdateAction, useUpdateState } from './update';

export const updateView = defineView({ pages: {}, start: startUpdateMirror });
