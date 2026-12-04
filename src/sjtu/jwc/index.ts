// 教务处通知：抓取学生通知列表，附件下载需经验证码。
import { defineModule } from '../../app/module';
import { implement } from '../../core/protocol/contract';
import { registerNoticeSource } from '../../modules/notifications';
import { registerSettingsSearch } from '../../modules/settings';
import { jwcContract } from './contract';
import {
  downloadJwcAttachment,
  getJwcCaptcha,
  getJwcNotice,
  jwcNoticeSource,
  medicalNoticeSource,
} from './main/jwc';

export const jwcModule = defineModule({
  id: 'jwc',
  ipc: implement(jwcContract, {
    notice: getJwcNotice,
    captcha: ({ noticeId, attachmentId }) => getJwcCaptcha(noticeId, attachmentId),
    download: ({ token, code }) => downloadJwcAttachment(token, code),
  }),
  register() {
    registerNoticeSource(jwcNoticeSource);
    registerNoticeSource(medicalNoticeSource);
    registerSettingsSearch({
      id: 'notice-source-shsmu-jwc',
      section: 'notifications',
      title: '医学院教务通知',
      keywords: ['交医', '订阅', '医学院', '教务处', '通知'],
    });
  },
});
