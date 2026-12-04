import { Compass } from 'lucide-react';
import { defineView } from '../../../app/module';
import { ShsmuPortalView } from './ShsmuPortalView';

export const shsmuPortalView = defineView({
  pages: {
    'shsmu-portal': {
      component: ShsmuPortalView,
      nav: { label: '交医服务', icon: Compass },
    },
  },
});
