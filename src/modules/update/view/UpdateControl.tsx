import { ExternalLink } from 'lucide-react';
import { Button } from '@dela-agent/ui/button';
import { DownloadProgress } from '../../../ui/download-progress';
import { SettingRow, SettingsGroup } from '../../settings/view';
import { useUpdateState, runUpdateAction, updateView } from './update';

export function UpdateControl() {
  const state = useUpdateState(({ snapshot }) => snapshot);

  if (!state) return null;
  const { status, button } = updateView(state);

  return (
    <SettingsGroup settingId="app-update">
      <SettingRow
        description={
          <span className="grid gap-0.5">
            <span>当前版本 {state.currentVersion}</span>
            {status && <span role="status">{status}</span>}
          </span>
        }
        settingId="check-update"
        title="软件更新"
      >
        {state.phase === 'downloading' ? (
          <DownloadProgress
            barClassName="w-16 md:w-40"
            label="更新下载进度"
            received={state.transferred}
            total={state.total}
          />
        ) : null}
        {button && (
          <div className="flex items-center gap-2">
            {button.action === 'openDownloadPage' && (
              <Button asChild size="sm" variant="ghost">
                <a
                  href="https://github.com/Chang-Yo/Dela/issues/new?template=bug_report.yml"
                  rel="noreferrer"
                  target="_blank"
                >
                  feedback
                </a>
              </Button>
            )}
            <Button
              onClick={() => {
                if (button.action === 'install')
                  useUpdateState.setState({ dismissedVersion: null });
                else void runUpdateAction(button.action);
              }}
              size="sm"
              variant={
                button.action === 'download' || button.action === 'install'
                  ? 'default'
                  : 'secondary'
              }
            >
              {button.action === 'openDownloadPage' && <ExternalLink />}
              {button.label}
            </Button>
          </div>
        )}
      </SettingRow>
    </SettingsGroup>
  );
}
