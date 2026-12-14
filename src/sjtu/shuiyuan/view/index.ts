import { defineView } from '../../../app/module';
import { subscribe } from '../../../core/protocol/contract';
import { shuiyuanContract, shuiyuanTopicFromUrl } from '../contract';
import { ShuiyuanCredential } from './ShuiyuanCredential';
import { ShuiyuanIcon } from './shuiyuan-icon';
import { ShuiyuanOnboardingStep } from './ShuiyuanOnboardingStep';
import { ShuiyuanView } from './ShuiyuanView';
import { openTopic } from './store';
import { openPost } from './use-shuiyuan';

export const shuiyuanChatSuggestion = { icon: ShuiyuanIcon, prompt: '现在水源有什么热点' };

export const shuiyuanView = defineView({
  pages: {
    shuiyuan: {
      component: ShuiyuanView,
      nav: { label: '水源(beta)', icon: ShuiyuanIcon },
      open({ topicId, postNumber, postId }) {
        if (topicId !== undefined) openTopic(topicId, postNumber);
        else if (postId !== undefined) openPost(postId);
      },
    },
  },
  notices: { shuiyuan: { label: '水源', icon: ShuiyuanIcon } },
  settings: { credentials: ShuiyuanCredential },
  onboarding: { component: ShuiyuanOnboardingStep },

  opensLink: (url) => shuiyuanTopicFromUrl(url) !== null,
  start(navigate) {
    const bridge = window.dela?.bridge;
    subscribe(shuiyuanContract, bridge, 'openTopic', ({ topicId, postNumber }) =>
      navigate({ page: 'shuiyuan', topicId, postNumber }),
    );
  },
});

export { shuiyuanClient } from './use-shuiyuan';
