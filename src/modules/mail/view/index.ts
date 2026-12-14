import { Mail } from 'lucide-react';
import { defineView } from '../../../app/module';
import { MailCredential } from './MailCredential';
import { MailOnboardingStep } from './MailOnboardingStep';
import { MailStorage } from './MailStorage';
import { MailReplyActions } from './MailReplyActions';
import { MailPage } from './MailView';
import { leaveComposer } from './compose-close';

export { leaveComposer, registerComposeSave, saveComposers } from './compose-close';
export { registerMailPreset, type MailPreset } from './presets';

export const mailChatSuggestion = { icon: Mail, prompt: '最近邮箱收到什么来信' };

export const mailView = defineView({
  pages: {
    mail: { component: MailPage, nav: { label: '邮箱', icon: Mail }, drawer: true },
  },
  notices: { mail: { label: '邮件', icon: Mail } },
  settings: { credentials: MailCredential, storage: MailStorage },
  onboarding: { component: MailOnboardingStep },
  leaveGuard: leaveComposer,
  chatReplyActions: MailReplyActions,
});
