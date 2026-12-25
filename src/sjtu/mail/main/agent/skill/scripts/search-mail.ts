import { getMailState, mailSearchSchema, searchMail } from '../../../api';
import {
  coverage,
  freshness,
  tool,
  toolError,
} from '../../../../../../core/capabilities/domain-tools';

export const searchMailTool = tool(
  'Search cached mail subjects and previews. Filter by sender, date, or folder. Get folderId from list_mail_folders.',
  mailSearchSchema,
  async (input) => {
    const account = getMailState().account;
    if (!account) throw toolError('NOT_CONFIGURED', 'Connect a mailbox in Mail Settings.');
    const { items, nextOffset, coverage: window } = searchMail(input);
    return {
      items,
      nextOffset,
      freshness: freshness('cached', account.lastSyncedAt),
      coverage: {
        // uid300 与 sync.ts 的 SYNC_WINDOW 对应。
        ...coverage('cached_subjects_and_snippets:uid300', false, [
          'Cache covers subjects and previews for up to 300 messages per folder.',
        ]),
        folders: window.folders,
      },
    };
  },
);
