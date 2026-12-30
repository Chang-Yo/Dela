import { browserClient } from '../../../browser/view';
import {
  MagpieDownloadButton,
  MagpieInstallButton,
  MagpieInstallStatus,
  useMagpieInstall,
} from '../magpie-install';
import { StepButton } from '../step-controls';
import { StepGuide } from '../step-guide';
import { AgentDiagram } from './AgentDiagram';

const guideUrl = 'https://dela.changyo.me/blog/magpie-mcp';

export function PluginStep({ onDone }: { onDone: () => void }) {
  const magpie = useMagpieInstall();

  return (
    <div className="@container flex items-start justify-center gap-6 md:gap-16">
      <AgentDiagram />
      <div className="grid min-w-0 max-w-105 flex-1 gap-6 [@media(max-height:640px)]:gap-3">
        <header className="grid gap-2">
          <h2 className="text-2xl font-semibold tracking-tight">将校园能力接入其他 Agent</h2>
          <p className="text-sm leading-relaxed text-ink-3">
            在 Codex、Claude Code 或 DeepSeek Harness 里查课表、读课件。
          </p>
        </header>
        <StepGuide
          steps={[
            { title: '下载并打开 Magpie', content: <MagpieDownloadButton /> },
            {
              title: '安装 Dela 插件',
              content: (
                <div className="grid justify-items-start gap-2" aria-live="polite">
                  <MagpieInstallButton install={magpie} />
                  <MagpieInstallStatus install={magpie} inWizard />
                </div>
              ),
            },
            {
              title: '在 Magpie 的「资源库」中导入 Dela MCP',
              content: (
                <p className="text-sm leading-relaxed text-ink-2">
                  打开「MCP 服务器 → Agent 中已有」，找到以{' '}
                  <span className="font-medium text-ink">dela-</span>{' '}
                  开头的服务。点击「导入」，勾选信任的 Agent 并确认。
                </p>
              ),
            },
          ]}
        />
        <div className="grid justify-items-center gap-4">
          <StepButton
            state="idle"
            idleLabel="完成配置"
            busyLabel="完成配置"
            successLabel="完成配置"
            type="button"
            onClick={onDone}
          />
          <a
            className="rounded-chip text-xs text-ink-2 underline underline-offset-4 transition-colors hover:text-accent-ink"
            href={guideUrl}
            onClick={(event) => {
              if (!window.dela) return;
              event.preventDefault();
              void browserClient.openExternal(guideUrl);
            }}
            rel="noreferrer"
            target="_blank"
          >
            查看详细安装教程
          </a>
        </div>
      </div>
    </div>
  );
}
