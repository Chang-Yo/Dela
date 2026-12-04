import { GraduationCap } from 'lucide-react';
import { defineView } from '../../../app/module';
import { ShsmuGradeView } from './ShsmuGradeView';

export const shsmuGradeView = defineView({
  pages: {
    'shsmu-grade': {
      component: ShsmuGradeView,
      nav: { label: '交医成绩', icon: GraduationCap },
    },
  },
});
