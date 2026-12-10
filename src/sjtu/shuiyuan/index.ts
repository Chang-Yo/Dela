import { migrateShuiyuanCredential } from './main/credentials';
// 水源社区：阅读、通知与帖子导出；水源链接在应用内打开。
import { shell, type WebContents } from 'electron';
import { defineModule } from '../../app/module';
import { registerBuiltinSkill } from '../../core/capabilities/skills';
import { registerResourceResolver } from '../../core/capabilities/resources';
import { hostPorts, registerSecretLabel } from '../../core/ports';
import { implement } from '../../core/protocol/contract';
import { registerNoticeSource } from '../../modules/notifications';
import {
  excludeFromBackup,
  registerCacheDirectory,
  registerSettingsSearch,
} from '../../modules/settings';
import { registerPreviewHost } from '../../modules/workspace';
import { shuiyuanContract } from './contract';
import { shuiyuanSchema } from './data/schema';
import { migrateShuiyuanSnapshots } from './data/legacy-export';
import { exportShuiyuanTopic } from './main/desktop-export';
import { shuiyuanSkill } from './main/agent';
import {
  bindShuiyuan,
  createShuiyuanMessage,
  createShuiyuanReply,
  createShuiyuanUpload,
  getShuiyuanCounts,
  getShuiyuanSiteStructure,
  getShuiyuanState,
  getShuiyuanTopic,
  listShuiyuanBookmarks,
  listShuiyuanMessages,
  listShuiyuanNotifications,
  listShuiyuanTopics,
  loadShuiyuanPosts,
  locateShuiyuanPost,
  markShuiyuanNotificationsRead,
  setShuiyuanBookmarked,
  setShuiyuanLiked,
  startShuiyuanAuth,
  unbindShuiyuan,
} from './main/api';
import { openShuiyuanLinkInApp } from './main/links';
import { handleShuiyuanMediaRequest } from './main/media';
import { shuiyuanNoticeSource } from './main/notice-source';
import { shuiyuanOnlineResourceResolver } from './main/resources';
import { snapshotDirectoryName } from './data/snapshot-files';
import { shuiyuanTopicUrl } from './main/api';

export const shuiyuanModule = defineModule({
  id: 'shuiyuan',
  schema: shuiyuanSchema,
  async migrateFiles() {
    try {
      migrateShuiyuanCredential();
    } catch (error) {
      return [`水源凭据迁移失败：${error instanceof Error ? error.message : String(error)}`];
    }
    return migrateShuiyuanSnapshots();
  },
  ipc: implement(shuiyuanContract, {
    state: () => getShuiyuanState(),
    startAuth: () => startShuiyuanAuth(hostPorts().workspaceClient() as WebContents),
    bind: (payload) => bindShuiyuan(payload),
    unbind: () => unbindShuiyuan(),
    siteStructure: () => getShuiyuanSiteStructure(),
    topics: ({ feed, moreUrl }) => listShuiyuanTopics(feed, moreUrl),
    topic: ({ id, postNumber }) => getShuiyuanTopic(id, postNumber),
    posts: ({ topicId, postIds }) => loadShuiyuanPosts(topicId, postIds),
    locatePost: (postId) => locateShuiyuanPost(postId),
    bookmarks: () => listShuiyuanBookmarks(),
    messages: () => listShuiyuanMessages(),
    notifications: () => listShuiyuanNotifications(),
    markNotificationsRead: () => markShuiyuanNotificationsRead(),
    counts: () => getShuiyuanCounts(),
    reply: ({ topicId, raw, replyToPostNumber }) =>
      createShuiyuanReply(topicId, raw, replyToPostNumber),
    upload: ({ fileName, base64 }) => createShuiyuanUpload(fileName, base64),
    message: ({ to, title, raw }) => createShuiyuanMessage(to, title, raw),
    setBookmarked: ({ topicId, on }) => setShuiyuanBookmarked(topicId, on),
    setLiked: ({ postId, liked }) => setShuiyuanLiked(postId, liked),
    exportToProject: ({ topicId, parentId }) => exportShuiyuanTopic(topicId, parentId),
    openInBrowser: (topicId) => shell.openExternal(shuiyuanTopicUrl(topicId)),
  }),
  register() {
    registerSettingsSearch({
      id: 'shuiyuan',
      section: 'connections',
      title: '水源社区',
      keywords: ['连接', '水源', '社区', '论坛', 'shuiyuan'],
    });
    registerSecretLabel('shuiyuan-key', '水源凭据');
    registerBuiltinSkill(shuiyuanSkill);
    registerNoticeSource(shuiyuanNoticeSource);
    registerResourceResolver('shuiyuan-online', shuiyuanOnlineResourceResolver);
    registerPreviewHost('shuiyuan', handleShuiyuanMediaRequest);
    // 升级生成的项目文件按普通文件备份。旧密文和本机专用的密钥留在原设备。
    excludeFromBackup(snapshotDirectoryName);
    registerCacheDirectory(new RegExp(`^${snapshotDirectoryName}/\\d+(?:\\.partial)?/thumbnails$`));
  },
  openLink: openShuiyuanLinkInApp,
});
