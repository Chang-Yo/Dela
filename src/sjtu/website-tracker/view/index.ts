import { Globe } from 'lucide-react';
import { defineView } from '../../../app/module';
import { subscribe } from '../../../core/protocol/contract';
import { showToast } from '../../../ui/toast';
import { websiteTrackerContract } from '../contract';
import { WebsiteTrackerView } from './WebsiteTrackerView';

export const websiteTrackerView = defineView({
  pages: {
    websiteTracker: {
      component: WebsiteTrackerView,
      nav: { label: '官网追踪', icon: Globe },
    },
  },
  notices: {
    website: { label: '官网追踪', icon: Globe },
  },
  start() {
    subscribe(websiteTrackerContract, window.dela?.bridge, 'alert', (event) => {
      showToast({
        variant: event.kind === 'updates' || event.kind === 'topic' ? 'neutral' : 'error',
        title: event.title,
        description: event.description,
      });
    });
  },
});
