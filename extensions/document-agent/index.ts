import { implement } from '@dela-agent/platform/contract';
import { defineModule } from '../../src/app/module';
import { selectionContract } from './contract';
import { selectionHandlers } from './main/selection';

export default defineModule({
  id: 'document-agent',
  ipc: implement(selectionContract, selectionHandlers),
});
