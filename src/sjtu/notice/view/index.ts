import { Megaphone } from 'lucide-react';
import { defineView } from '../../../app/module';
import { NoticeSubscriptions } from './NoticeSubscriptions';

export const noticeView = defineView({
  pages: {},
  notices: { notice: { label: '院系通知', icon: Megaphone } },
  settings: { credentials: NoticeSubscriptions },
});
