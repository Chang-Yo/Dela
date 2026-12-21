import { Lightbulb } from 'lucide-react';
import { SelectionExplanation } from './SelectionExplanation';
import { MomentActions, type ContentLoader } from '../../../src/modules/document/view';

const selectionAction: ContentLoader['selectionAction'] = {
  label: '解释',
  Icon: Lightbulb,
  Panel: SelectionExplanation,
};

export const documentAgent = { selectionAction, MomentActions };
