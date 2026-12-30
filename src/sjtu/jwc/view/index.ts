import { lazy } from 'react';
import { GraduationCap } from 'lucide-react';
import { defineView } from '../../../app/module';

const JwcNoticeView = lazy(() =>
  import('./JwcNoticeView').then((module) => ({ default: module.JwcNoticeView })),
);

export const jwcView = defineView({
  pages: { jwc: { component: JwcNoticeView } },
  notices: { jwc: { label: '教务处', icon: GraduationCap } },
});
