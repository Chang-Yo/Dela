import { z } from 'zod';
import { getMailState, listMailFolders } from '../../../api';
import {
  coverage,
  freshness,
  tool,
  toolError,
} from '../../../../../../core/capabilities/domain-tools';

export const listMailFoldersTool = tool(
  'List mailbox folders and sync status. Use a folder ID from the result in search_mail.',
  z.object({}).strict(),
  async () => {
    const account = getMailState().account;
    if (!account) throw toolError('NOT_CONFIGURED', 'Connect a mailbox in Mail Settings.');
    const folders = listMailFolders();
    return {
      items: folders,
      freshness: freshness('cached', account.lastSyncedAt),
      coverage: coverage(
        'cached_folders',
        folders.length > 0,
        folders.length ? undefined : ['Mailbox has not synced.'],
      ),
    };
  },
);
