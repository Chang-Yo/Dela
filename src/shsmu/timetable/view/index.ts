import { CalendarDays } from 'lucide-react';
import { defineView } from '../../../app/module';
import { ShsmuTimetableCredential } from './ShsmuTimetableCredential';
import { ShsmuTimetableView } from './ShsmuTimetableView';

export const shsmuTimetableView = defineView({
  pages: {
    'shsmu-timetable': {
      component: ShsmuTimetableView,
      nav: { label: '交医课表', icon: CalendarDays },
    },
  },
  settings: { credentials: ShsmuTimetableCredential },
});
