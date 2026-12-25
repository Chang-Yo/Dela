import { defineModule } from '../../app/module';
import { registerBuiltinSkill } from '../../core/capabilities/skills';
import { implement } from '../../core/protocol/contract';
import { registerNoticeSource } from '../../modules/notifications';
import { websiteTrackerContract } from './contract';
import { websiteTrackerSkill } from './main/agent';
import {
  addWebsiteSite,
  addWebsiteSuppression,
  configureWebsiteDelivery,
  createWebsiteTopicAlert,
  deleteWebsiteTopicAlert,
  dismissWebsitePost,
  exportWebsiteFeed,
  grantWebsiteConsent,
  listWebsiteCards,
  listWebsiteChannels,
  listWebsiteSuppressions,
  listWebsiteTopicAlerts,
  listWebsiteTopicMatches,
  previewWebsitePreference,
  previewWebsiteTopicAlert,
  refreshWebsiteSite,
  removeWebsiteSite,
  removeWebsiteSuppression,
  retryWebsiteModel,
  setWebsiteChannelPolicy,
  setWebsiteSignalLevel,
  startWebsiteTracker,
  stopWebsiteTracker,
  updateWebsitePreference,
  updateWebsiteTopicAlert,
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
    setSignalLevel: setWebsiteSignalLevel,
    configureDelivery: configureWebsiteDelivery,
    listChannels: listWebsiteChannels,
    setChannelPolicy: setWebsiteChannelPolicy,
    previewPreference: previewWebsitePreference,
    listSuppressions: listWebsiteSuppressions,
    addSuppression: addWebsiteSuppression,
    removeSuppression: removeWebsiteSuppression,
    dismissPost: dismissWebsitePost,
    listTopicAlerts: listWebsiteTopicAlerts,
    createTopicAlert: createWebsiteTopicAlert,
    updateTopicAlert: updateWebsiteTopicAlert,
    deleteTopicAlert: deleteWebsiteTopicAlert,
    listTopicMatches: listWebsiteTopicMatches,
    previewTopicAlert: previewWebsiteTopicAlert,
    exportFeed: exportWebsiteFeed,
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
