import { GraduationCap } from 'lucide-react';
import { defineView } from '../../../app/module';
import { ShsmuJwcView } from './ShsmuJwcView';

export const shsmuJwcView = defineView({
  pages: {
    'shsmu-jwc': {
      component: ShsmuJwcView,
      nav: { label: '交医教务', icon: GraduationCap },
    },
  },
  notices: { 'shsmu-jwc': { label: '交医教务处', icon: GraduationCap } },
});
