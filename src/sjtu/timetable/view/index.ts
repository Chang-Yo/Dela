import { lazy } from 'react';
import { CalendarDays } from 'lucide-react';
import { defineView } from '../../../app/module';
import { TimetableOnboardingStep } from './TimetableOnboardingStep';

const TimetableView = lazy(() =>
  import('./TimetableView').then((module) => ({ default: module.TimetableView })),
);

export const timetableView = defineView({
  pages: { timetable: { component: TimetableView, nav: { label: '课表', icon: CalendarDays } } },
  onboarding: { component: TimetableOnboardingStep },
});
