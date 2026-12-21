import { createContext, useContext } from 'react';
import { parseRemoteNodeId } from '../../remotes/contract';
import type { ContentLoader } from './loader';
import type { MomentActions } from './MomentActions';
export const PdfActions = createContext<{
  selectionAction?: ContentLoader['selectionAction'];
  MomentActions?: typeof MomentActions;
}>({});
export function useSelectionAction(entryId?: string) {
  const { selectionAction } = useContext(PdfActions);
  return entryId && parseRemoteNodeId(entryId) ? undefined : selectionAction;
}
