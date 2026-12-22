import { implement } from '@dela-agent/platform/contract';
import { defineModule, type InnerHost } from '../../host/module';
import { selectionContract } from './contract';
import { createSelectionHandlers } from './main/selection';

export default function documentAgent({ lookupEntry }: Pick<InnerHost, 'lookupEntry'>) {
  return defineModule({
    id: 'document-agent',
    ipc: implement(selectionContract, createSelectionHandlers(lookupEntry)),
  });
}
