import { defineModule } from '../../app/module';
import { registerBuiltinSkill } from '../../core/capabilities/skills';
import { implement } from '../../core/protocol/contract';
import { registerNoticeSource } from '../../modules/notifications';
import { websiteTrackerContract } from './contract';
import { websiteTrackerSkill } from './main/agent';
import {
  addWebsiteSite,
  grantWebsiteConsent,
  listWebsiteCards,
  refreshWebsiteSite,
  removeWebsiteSite,
  retryWebsiteModel,
  startWebsiteTracker,
  stopWebsiteTracker,
  updateWebsitePreference,
  websiteTrackerNoticeSource,
} from './main/tracker';

export const websiteTrackerModule = defineModule({
  id: 'website-tracker',
  ipc: implement(websiteTrackerContract, {
    list: listWebsiteCards,
    add: addWebsiteSite,
    refresh: refreshWebsiteSite,
    updatePreference: updateWebsitePreference,
    remove: removeWebsiteSite,
    grantConsent: grantWebsiteConsent,
    retryModel: retryWebsiteModel,
  }),
  register() {
    registerNoticeSource(websiteTrackerNoticeSource);
    registerBuiltinSkill(websiteTrackerSkill);
  },
  start() {
    void startWebsiteTracker().catch((error: unknown) => {
      console.error('Website tracker startup failed', error);
    });
    return () => {
      void stopWebsiteTracker();
    };
  },
});
