import type { ReactNode } from 'react';
import type { Navigate, ViewDefinition } from '../../../../../../host/module';
import { AboutSection } from './AboutSection';
import { AppearanceSection } from './AppearanceSection';
import { CapabilitiesSection } from './agent/CapabilitiesSection';
import { CommandsSection } from './agent/CommandsSection';
import { DemosSection } from './DemosSection';
import { GeneralSection } from './GeneralSection';
import { LlmSection } from './agent/LlmSection';
import { McpSection } from './agent/McpSection';
import { NotificationsSection } from './NotificationsSection';
import { PrivacySection } from './PrivacySection';
import { SkillsSection } from './agent/SkillsSection';
import { StorageSection } from './StorageSection';
import { TermsSection } from './TermsSection';
import { ConnectionsSection } from './ConnectionsSection';
import { SettingsNav, type SettingsSectionId } from './SettingsNav';
import type { ThemePreference, ZoomPreference } from '../contract';

type SettingsViewProps = {
  section: SettingsSectionId;
  onSectionChange: (section: SettingsSectionId) => void;
  views: ViewDefinition[];
  navigate: Navigate;
  shellSections: Partial<Record<SettingsSectionId, ReactNode>>;
  fontSize: number;
  onFontSizeChange: (size: number) => Promise<void>;
  onThemeChange: (theme: ThemePreference) => Promise<void>;
  onZoomChange: (zoom: ZoomPreference) => Promise<void>;
  theme: ThemePreference;
  zoom: ZoomPreference;
};

export function SettingsView({
  section,
  onSectionChange,
  views,
  navigate,
  shellSections,
  fontSize,
  onFontSizeChange,
  onThemeChange,
  onZoomChange,
  theme,
  zoom,
}: SettingsViewProps) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface md:flex-row">
      <SettingsNav onSectionChange={onSectionChange} value={section} />
      <div key={section} className="min-h-0 min-w-0 flex-1 overflow-y-auto [scrollbar-width:none]">
        <div className="mx-auto w-full max-w-228 px-4 pb-8 pt-5 md:px-10 md:pt-8">
          {section === 'general' && <GeneralSection />}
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
          {section === 'notifications' && <NotificationsSection views={views} />}
          {section === 'storage' && <StorageSection views={views} />}
          {shellSections[section]}
          {section === 'connections' && <ConnectionsSection navigate={navigate} views={views} />}
          {section === 'providers' && <LlmSection />}
          {section === 'capabilities' && <CapabilitiesSection />}
          {section === 'commands' && <CommandsSection />}
          {section === 'skills' && <SkillsSection />}
          {section === 'mcp' && <McpSection />}
          {section === 'about' && <AboutSection />}
          {section === 'demos' && <DemosSection />}
          {section === 'privacy' && <PrivacySection />}
          {section === 'terms' && <TermsSection />}
        </div>
      </div>
    </div>
  );
}
