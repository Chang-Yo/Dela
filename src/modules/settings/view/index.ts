import { lazy } from 'react';

export { settingsClient, useFontPreferences, useWallpaper } from './client';
export { FeedbackDialog, useFeedbackUpdates } from './FeedbackDialog';
export { CredentialDialog } from './CredentialDialog';
export { CredentialRow, DisconnectButton } from './CredentialRow';
export { DelaBrand } from './dela-brand';
export { ProxySetting } from './AgentProxySetting';
export { SectionHeader } from './SectionHeader';
export { SettingRow } from './SettingRow';
export { SettingsGroup, SettingsGroupLabel } from './SettingsGroup';
export const SettingsView = lazy(() =>
  import('./SettingsView').then((module) => ({ default: module.SettingsView })),
);
