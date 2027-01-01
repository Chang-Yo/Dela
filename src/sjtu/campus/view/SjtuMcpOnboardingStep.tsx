import { Download } from 'lucide-react';
import sjtuMark from '../../../../assets/onboarding/sjtu-mcp.svg';
import { openExternalLink } from '../../../modules/browser/view';
import { StepGuide } from '../../../modules/onboarding/view';
import { Button } from '../../../ui/button';
import { GithubMark } from '../../../ui/github-mark';
import { cn } from '../../../ui/lib/cn';
import styles from './sjtu-mcp.module.css';

const links = [
  { label: '官网下载', href: 'https://sjtumcp.changyo.me/', icon: Download, variant: 'default' },
  {
    label: '在 GitHub 上支持我们',
    href: 'https://github.com/Dela-Agent-Project/SJTU-MCP',
    icon: GithubMark,
    variant: 'outline',
  },
] as const;

export function SjtuMcpOnboardingStep() {
  return (
    <div className="@container">
      <div className="flex flex-col items-center justify-center gap-5 @2xl:flex-row @2xl:gap-10 @3xl:gap-14 @4xl:gap-18">
        <div
          aria-hidden="true"
          className={cn(
            styles.poster,
            'flex h-20 w-full max-w-105 shrink-0 select-none items-center justify-center gap-2 rounded-window text-on-media @2xl:aspect-3/4 @2xl:h-auto @2xl:min-h-96 @2xl:w-2/5 @2xl:max-w-88 @2xl:flex-col @2xl:gap-4',
          )}
        >
          <img src={sjtuMark} className="size-12 @2xl:size-24 @3xl:size-28 @4xl:size-30" alt="" />
          <span
            className={cn(
              styles.wordmark,
              'text-3xl font-bold leading-none tracking-tight @2xl:text-4xl @3xl:text-5xl @4xl:text-6xl',
            )}
          >
            SJTU-MCP
          </span>
          <p
            className="hidden text-center text-base leading-snug tracking-tight @2xl:block @3xl:mt-2 @3xl:text-lg @4xl:text-xl"
            lang="en"
          >
            Connect SJTU capabilities
            <br />
            to your own agents.
          </p>
        </div>
        <div
          className={cn(
            styles.details,
            'grid w-full min-w-0 max-w-105 gap-5 @2xl:flex-1 @2xl:gap-12 @4xl:max-w-116',
          )}
        >
          <header className="grid gap-2">
            <h2 className="text-3xl font-semibold tracking-tight @3xl:text-4xl" lang="en">
              Introducing SJTU-MCP
            </h2>
            <p className="text-balance text-sm leading-relaxed text-ink-2 @4xl:text-base">
              把交大校园服务接入 Codex、DeepSeek Harness 等任意 Agent。
            </p>
          </header>
          <StepGuide
            variant="summary"
            steps={[
              {
                title: '下载并安装',
                content: '选择 Windows、macOS 或 Linux 版本。',
              },
              {
                title: '登录校园账号',
                content: '按需连接 Canvas 或交大邮箱，查校历免登录。',
              },
              {
                title: '接入常用 Agent',
                content: '在「接入 Agent」选好客户端，点「写入配置」。',
              },
            ]}
          />
          <div className="flex flex-wrap gap-3">
            {links.map(({ label, href, icon: Icon, variant }) => (
              <Button
                key={href}
                asChild
                variant={variant}
                size="lg"
                className="gap-2 has-[>svg]:px-5 @3xl:text-base @3xl:has-[>svg]:px-6"
              >
                <a href={href} target="_blank" rel="noreferrer" onClick={openExternalLink}>
                  <Icon aria-hidden="true" />
                  {label}
                </a>
              </Button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
