// 院系通知订阅：用户登记各部处通知公告列表页，通用解析抓取新公告并汇入通知中心。
import { defineModule } from '../../app/module';
import { implement } from '../../core/protocol/contract';
import { registerNoticeSource } from '../../modules/notifications';
import { noticeContract } from './contract';
import { noticeSchema } from './data/schema';
import { addFeed, listFeeds, noticeSource, removeFeed } from './main/notice';

export const noticeModule = defineModule({
  id: 'notice',
  schema: noticeSchema,
  ipc: implement(noticeContract, {
    list: () => listFeeds(),
    add: (url) => addFeed(url),
    remove: (id) => removeFeed(id),
  }),
  register() {
    registerNoticeSource(noticeSource);
  },
});
