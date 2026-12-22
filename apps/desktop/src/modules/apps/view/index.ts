import { lazy } from 'react';
import { Blocks } from 'lucide-react';
import { defineView } from '../../../../../../host/module';
import { subscribe } from '@dela-agent/platform/contract';
import { appsContract } from '../contract';
export { appLibrary } from './Library';
export { useApps, appsClient, useAppNotices } from './client';

export const appsView = defineView({
  pages: {
    apps: { component: lazy(() => import('./AppsPage')), nav: { label: '应用', icon: Blocks } },
    application: { component: lazy(() => import('./ApplicationPage')) },
  },
  opensLink: (url) => url.startsWith('https://app.dela.invalid/'),
  start(navigate) {
    subscribe(appsContract, window.dela?.bridge, 'navigate', (target) =>
      navigate({ page: 'application', ...target }),
    );
  },
});
