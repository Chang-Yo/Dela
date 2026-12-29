import type { ReactNode } from 'react';
import type { Navigate, ViewDefinition } from '../../../app/module';
import { AboutSection } from './AboutSection';
import { AppearanceSection } from './AppearanceSection';
import { CapabilitiesSection } from './agent/CapabilitiesSection';
import { CommandsSection } from './agent/CommandsSection';
import { CampusPrefsSection } from './CampusPrefsSection';
import { DemosSection } from './DemosSection';
import { GeneralSection } from './GeneralSection';
import { LlmSection } from './agent/LlmSection';
import { McpSection } from './agent/McpSection';
import { NotificationsSection } from './NotificationsSection';
import { SkillsSection } from './agent/SkillsSection';
import { StorageSection } from './StorageSection';
import { ConnectionsSection } from './ConnectionsSection';
import type { SettingsSectionId, ThemePreference, ZoomPreference } from '../contract';

type SettingsViewProps = {
  section: SettingsSectionId;
  views: ViewDefinition[];
  navigate: Navigate;
  shellSections: Partial<Record<SettingsSectionId, ReactNode>>;
  browserProxy?: ReactNode;
  storageExtra?: ReactNode;
  fontSize: number;
  onFontSizeChange: (size: number) => Promise<void>;
  onThemeChange: (theme: ThemePreference) => Promise<void>;
  onZoomChange: (zoom: ZoomPreference) => Promise<void>;
  theme: ThemePreference;
  zoom: ZoomPreference;
};

export function SettingsView({
  section,
  views,
  navigate,
  shellSections,
  browserProxy,
  storageExtra,
  fontSize,
  onFontSizeChange,
  onThemeChange,
  onZoomChange,
  theme,
  zoom,
}: SettingsViewProps) {
  return (
    <div className="settings-view min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-gutter-stable">
      <div className="mx-auto w-full max-w-228 px-4 pb-8 pt-5 md:px-8 lg:px-10 lg:pt-8">
        {section === 'general' && <GeneralSection browserProxy={browserProxy} />}
        {section === 'appearance' && (
          <AppearanceSection
            fontSize={fontSize}
            onFontSizeChange={onFontSizeChange}
            onThemeChange={onThemeChange}
            onZoomChange={onZoomChange}
            theme={theme}
            zoom={zoom}
          />
        )}
        {section === 'notifications' && <NotificationsSection />}
        {section === 'workspaceStorage' && <StorageSection extra={storageExtra} views={views} />}
        {shellSections[section]}
        {section === 'connections' && <ConnectionsSection navigate={navigate} views={views} />}
        {section === 'campusPrefs' && <CampusPrefsSection views={views} />}
        {section === 'providers' && <LlmSection />}
        {section === 'capabilities' && <CapabilitiesSection />}
        {section === 'commands' && <CommandsSection />}
        {section === 'skills' && <SkillsSection />}
        {section === 'mcp' && <McpSection />}
        {section === 'about' && <AboutSection />}
        {section === 'demos' && <DemosSection />}
      </div>
    </div>
  );
}
