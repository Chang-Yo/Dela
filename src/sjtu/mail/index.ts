import { migrateMailCredentials } from './main/credentials';
import { defineModule } from '../../app/module';
import { registerBuiltinSkill } from '../../core/capabilities/skills';
import { registerResourceResolver } from '../../core/capabilities/resources';
import { emit, registerSecretLabel } from '../../core/ports';
import { implement } from '../../core/protocol/contract';
import { registerSearchProvider } from '../../modules/search';
import { registerSettingsSearch } from '../../modules/settings';
import { mailContract } from './contract';
import { mailSchema } from './data/schema';
import {
  confirmDraftClose,
  downloadAttachment,
  hasMailComposer,
  pickComposeAttachments,
  setComposeActive,
} from './main/actions';
import { mailSkill } from './main/agent';
import {
  configureMailAccount,
  deleteMailMessage,
  disconnectMailAccount,
  emptyMailTrash,
  getMailState,
  getMailTrashRetention,
  listMailFolders,
  listMailMessages,
  listMailTrash,
  markMailSeen,
  purgeMailMessage,
  readMailMessage,
  restoreMailMessage,
  sendMessage,
  setMailTrashRetention,
  startMailSync,
} from './main/api';
import {
  deleteLocalDraft,
  isPreparedSent,
  listLocalDrafts,
  markPreparedSent,
  openEmailDraft,
  saveLocalDraft,
} from './main/drafts';
import { registerMailNotices } from './main/notice-source';
import { attachmentResourceResolver, mailResourceResolver } from './main/resources';
import { mailSearch } from './main/search';
import { addComposeImage, releaseComposeFiles } from './main/send';
import { updateMailPassword } from './main/sync';

export { mailAttachment, readMailMessage, saveMailAttachment } from './main/api';
export { openEmailDraft, prepareEmail } from './main/drafts';

const REFRESH_MS = 5 * 60_000;

function syncInBackground() {
  try {
    if (getMailState().account) startMailSync();
  } catch (error) {
    console.error('Mail background sync failed', error);
  }
}

export const mailModule = defineModule({
  id: 'mail',
  schema: mailSchema,
  async migrateFiles() {
    try {
      migrateMailCredentials();
      return [];
    } catch (error) {
      return [`邮箱凭据迁移失败：${error instanceof Error ? error.message : String(error)}`];
    }
  },
  ipc: implement(mailContract, {
    state: getMailState,
    configure: configureMailAccount,
    updatePassword: updateMailPassword,
    disconnect: disconnectMailAccount,
    folders: listMailFolders,
    messages: ({ folderId, limit }) => listMailMessages(folderId, limit),
    message: readMailMessage,
    markSeen: markMailSeen,
    deleteMessage: deleteMailMessage,
    restoreMessage: restoreMailMessage,
    purgeMessage: purgeMailMessage,
    emptyTrash: emptyMailTrash,
    trash: listMailTrash,
    trashRetention: getMailTrashRetention,
    setTrashRetention: setMailTrashRetention,
    downloadAttachment,
    pickComposeFiles: pickComposeAttachments,
    addComposeImage,
    releaseComposeFiles,
    send: sendMessage,
    openDraft: openEmailDraft,
    saveDraft: saveLocalDraft,
    drafts: listLocalDrafts,
    deleteDraft: deleteLocalDraft,
    preparedSent: isPreparedSent,
    markPreparedSent,
    confirmDraftClose,
    setComposeActive,
    sync: startMailSync,
  }),
  register() {
    registerSettingsSearch({
      id: 'mail',
      section: 'connections',
      title: '邮箱',
      keywords: ['连接', '邮箱', '邮件', '密码', '退出登录', 'imap', 'smtp', 'mail'],
    });
    registerSettingsSearch({
      id: 'mail-trash-retention',
      section: 'campusPrefs',
      title: '已删除邮件保留',
      keywords: ['邮件', '邮箱', '删除', '回收站', '保留', 'trash'],
    });
    registerSecretLabel('mail-credentials', '邮箱凭据');
    registerBuiltinSkill(mailSkill);
    registerResourceResolver('mail', mailResourceResolver);
    registerResourceResolver('attachment', attachmentResourceResolver);
    registerSearchProvider(mailSearch);
    registerMailNotices();
  },
  handlePreventUnload(quitting) {
    if (!hasMailComposer()) return false;
    emit(mailContract, 'requestClose', quitting);
    return true;
  },
  start() {
    const initial = setTimeout(syncInBackground, 5_000);
    const timer = setInterval(syncInBackground, REFRESH_MS);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  },
});
