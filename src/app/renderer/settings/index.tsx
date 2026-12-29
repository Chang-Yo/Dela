import { views } from '../../views';
import { RemoteSection } from '../../../modules/remotes/view';
import type {
  SettingsSectionId,
  ThemePreference,
  ZoomPreference,
} from '../../../modules/settings/contract';
import { SettingsView } from '../../../modules/settings/view';
import { useNavigationStore } from '../navigation/view';
import { purgeRemovedEntries } from '../workbench/removed-cleanup';
import { NewRemoteProjectDialog } from '../workspace/remote/NewRemoteProjectDialog';
import { ArchivedSection } from '../../../modules/chat/view';
import { BrowserProxySetting, BrowserSection } from './sections/BrowserSection';
import { ShortcutsSection } from './sections/ShortcutsSection';
import { ResetLayoutRow, WorkDirectoryRow } from './sections/workspace-rows';

export function SettingsPage(props: {
  section: SettingsSectionId;
  fontSize: number;
  onFontSizeChange: (size: number) => Promise<void>;
  onThemeChange: (theme: ThemePreference) => Promise<void>;
  onZoomChange: (zoom: ZoomPreference) => Promise<void>;
  theme: ThemePreference;
  zoom: ZoomPreference;
}) {
  const navigate = useNavigationStore((state) => state.navigate);
  const openProject = useNavigationStore((state) => state.openProject);

  return (
    <SettingsView
      {...props}
      browserProxy={<BrowserProxySetting />}
      navigate={navigate}
      shellSections={{
        browser: <BrowserSection />,
        shortcuts: <ShortcutsSection />,
        archived: <ArchivedSection navigate={navigate} />,
        remotes: (
          <RemoteSection
            NewProjectDialog={NewRemoteProjectDialog}
            onOpenProject={openProject}
            onProjectsRemoved={purgeRemovedEntries}
          />
        ),
      }}
      storageExtra={
        <>
          <WorkDirectoryRow />
          <ResetLayoutRow />
        </>
      }
      views={views}
    />
  );
}
