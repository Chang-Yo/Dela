import { Globe } from 'lucide-react';
import { defineView } from '../../../app/module';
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
});
