import { Lightbulb } from 'lucide-react';
import { SelectionExplanation } from '../../../modules/chat/view';
import { MomentActions, type ContentLoader } from '../../../modules/document/view';

const selectionAction: ContentLoader['selectionAction'] = {
  label: '解释',
  Icon: Lightbulb,
  Panel: SelectionExplanation,
};

export const documentAgent =
  import.meta.env.VITE_DELA_DOCUMENT_AGENT === 'off'
    ? undefined
    : { selectionAction, MomentActions };
