import { useState, useTransition } from 'react';
import logo from '../../../../assets/Dela_Logo.png';
import { Button } from '../../../ui/button';
import { settingsClient } from '../../settings/view';
import { ConsentCheckboxes } from './ConsentCheckboxes';
import { OnboardingWindowBar } from './onboarding-window-bar';

type BackupState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'exported'; path: string; skipped: string[] }
  | { kind: 'failed'; reason?: string };

type ConsentStepProps = {
  canBackup: boolean;
  onAgree: () => void;
};

/**
 * 老用户条款更新页：「同意并继续」在双勾选完成前禁用。
 * 「不同意并退出」走 window.quit() 真正结束进程；窗口栏关闭只收进托盘。
 */
export function ConsentStep({ canBackup, onAgree }: ConsentStepProps) {
  const [pending, startTransition] = useTransition();
  const [saveFailed, setSaveFailed] = useState(false);
  const [termsChecked, setTermsChecked] = useState(false);
  const [riskChecked, setRiskChecked] = useState(false);
  const [backup, setBackup] = useState<BackupState>({ kind: 'idle' });
  const offersBackup = canBackup && Boolean(window.dela);

  const agree = () => {
    setSaveFailed(false);
    startTransition(() => settingsClient.recordConsent().then(onAgree, () => setSaveFailed(true)));
  };

  const runBackup = async () => {
    if (!window.dela || backup.kind === 'running') return;
    setBackup({ kind: 'running' });
    try {
      const result = await settingsClient.exportData();
      if (result.status === 'cancelled') setBackup({ kind: 'idle' });
      else if (result.status === 'failed') setBackup({ kind: 'failed', reason: result.reason });
      else setBackup({ kind: 'exported', path: result.path, skipped: result.skipped });
    } catch {
      setBackup({ kind: 'failed' });
    }
  };

  const backupHint = () => {
    if (backup.kind === 'running') return '正在导出本机数据…';
    if (backup.kind === 'failed')
      return backup.reason ? `导出失败：${backup.reason}` : '导出失败，可以稍后重试。';
    if (backup.kind === 'exported') {
      const skipped = backup.skipped.length
        ? `；以下数据没有复制成功：${backup.skipped.join('、')}，导出内容可能不完整`
        : '';
      return `已导出到 ${backup.path}${skipped}`;
    }
    return '导出内容包含凭据与密钥，建议保存到本机位置。';
  };

  const busy = pending || backup.kind === 'running';
  const canContinue = termsChecked && riskChecked && !busy;

  return (
    <div className="grid h-dvh grid-rows-[auto_1fr] theme-light bg-page text-ink">
      <OnboardingWindowBar />

      <div className="grid min-h-0 place-items-center overflow-y-auto px-6 py-8">
        <div className="grid w-full max-w-lg gap-6 rounded-card border border-line bg-surface p-7 shadow-card">
          <header className="grid gap-3">
            <img alt="Dela" className="size-11" src={logo} />
            <div className="grid gap-1.5">
              <h1 className="text-xl font-semibold tracking-tight text-ink">条款已更新</h1>
              <p className="text-sm leading-relaxed text-ink-2">
                我们的条款做了一些更改。请先阅读新版条款，勾选确认后继续使用 Dela。
              </p>
            </div>
          </header>

          <div className="rounded-card border border-line bg-inset p-4">
            <ConsentCheckboxes
              disabled={busy}
              onRiskChange={setRiskChecked}
              onTermsChange={setTermsChecked}
              riskChecked={riskChecked}
              termsChecked={termsChecked}
            />
          </div>

          {saveFailed && !pending && (
            <p className="text-sm text-danger" role="alert">
              同意记录保存失败，请重试。
            </p>
          )}

          {offersBackup && (
            <p className="text-xs leading-relaxed text-ink-3" role="status">
              {backupHint()}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2.5">
              {offersBackup && (
                <Button disabled={busy} onClick={() => void runBackup()} variant="outline">
                  导出本机数据
                </Button>
              )}
              <Button
                disabled={busy}
                onClick={() => {
                  window.dela?.window.quit();
                }}
                variant="outline"
              >
                不同意并退出
              </Button>
            </div>
            <Button disabled={!canContinue} onClick={agree}>
              同意并继续
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
