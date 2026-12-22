import { SectionHeader } from './SectionHeader';
import { SettingsGroup } from '@dela-internal/components/settings-group';
import type { Navigate, ViewDefinition } from '../../../../../../host/module';

export function ConnectionsSection({
  navigate,
  views,
}: {
  navigate: Navigate;
  views: ViewDefinition[];
}) {
  return (
    <div className="grid gap-10">
      <SectionHeader title="凭据" />
      <SettingsGroup>
        <ul className="grid">
          {views.map(({ settings }, index) => {
            const Credential = settings?.credentials;
            return Credential && <Credential key={index} navigate={navigate} />;
          })}
        </ul>
      </SettingsGroup>
    </div>
  );
}
