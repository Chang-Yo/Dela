import { SectionHeader } from './SectionHeader';
import { SettingsGroup } from './SettingsGroup';
import type { ViewDefinition } from '../../../app/module';

export function CampusPrefsSection({ views }: { views: ViewDefinition[] }) {
  const entries = views.flatMap(({ settings }, index) => {
    const Prefs = settings?.campusPrefs;
    return Prefs ? [<Prefs key={index} />] : [];
  });

  return (
    <div className="grid gap-10" data-setting-id="campusPrefs">
      <SectionHeader title="服务偏好" />
      {entries.length > 0 ? (
        <SettingsGroup>{entries}</SettingsGroup>
      ) : (
        <p className="text-sm text-ink-3">暂无可配置的服务偏好。</p>
      )}
    </div>
  );
}
