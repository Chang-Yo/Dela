import { Bird } from 'lucide-react';
import { Card } from '@kynthos/ui/Card';
import { MagpieInstallButton, MagpieInstallStatus, useMagpieInstall } from '../magpie-install';
import { StepButton } from '../step-controls';

export function PluginStep({ onDone }: { onDone: () => void }) {
  const magpie = useMagpieInstall();

  return (
    <div className="grid gap-7">
      <header className="grid gap-2">
        <h2 className="text-2xl font-semibold tracking-tight">可选插件</h2>
      </header>
      <Card className="flex flex-wrap items-center gap-4" padding={4}>
        <Bird className="size-5 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">magpie</h3>
          <p className="text-xs text-ink-2">
            由 magpie 统一管理 Dela 的模型、MCP 服务器和 Skills。
          </p>
          <div className="mt-2 empty:hidden">
            <MagpieInstallStatus install={magpie} />
          </div>
        </div>
        <MagpieInstallButton install={magpie} />
      </Card>
      <StepButton
        state="idle"
        idleLabel="完成配置"
        busyLabel="完成配置"
        successLabel="完成配置"
        type="button"
        onClick={onDone}
      />
    </div>
  );
}
