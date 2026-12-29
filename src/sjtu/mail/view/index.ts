import { lazy } from 'react';
import { Mail } from 'lucide-react';
import { defineView } from '../../../app/module';
import { MailCredential } from './MailCredential';
import { MailOnboardingStep } from './MailOnboardingStep';
import { MailStorage } from './MailStorage';
import { MailReplyActions } from './MailReplyActions';
import { leaveComposer, saveComposers } from './compose-close';

const MailPage = lazy(() => import('./MailView').then((module) => ({ default: module.MailPage })));

export const mailChatSuggestion = { icon: Mail, prompt: '最近邮箱收到什么来信' };

export const mailView = defineView({
  pages: {
    mail: { component: MailPage, nav: { label: '邮箱', icon: Mail }, drawer: true },
  },
  notices: { mail: { label: '邮件', icon: Mail } },
  settings: { credentials: MailCredential, campusPrefs: MailStorage },
  onboarding: { component: MailOnboardingStep },
  leaveGuard: leaveComposer,
  async beforeInstall() {
    if (!(await saveComposers()))
      throw new Error('邮件草稿未能保存或正在发送，请处理后再安装更新。');
  },
  chatReplyActions: MailReplyActions,
});
