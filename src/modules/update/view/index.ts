import { defineView } from '../../../app/module';
import { startUpdateMirror } from './update';
export { onUpdateEvent, updateClient } from './client';
export { highlights as releaseDemos } from './notes';
export { ReleaseDemos, ReleaseNotesDialog } from './ReleaseNotesGate';
export { UpdateBadge } from './UpdateBadge';
export { UpdateControl } from './UpdateControl';
export { UpdatePrompt } from './UpdatePrompt';
export { runUpdateAction, useUpdateState } from './update';

export const updateView = defineView({ pages: {}, start: startUpdateMirror });
