import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Blocks, ChevronDown, ExternalLink, PackagePlus, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@kynthos/ui/Button';
import { Switch } from '@kynthos/ui/Switch';
import { Spinner } from '@kynthos/ui/Spinner';
import { showToast } from '@dela-internal/components/toaster';
import { cn } from '@dela-internal/components/lib/cn';
import { errorMessage } from '@dela-agent/platform/contract';
import type { Navigate } from '../../../../../../host/module';
import type { AppInfo } from '../contract';
import { appsClient, useApps } from './client';

function AppRow({ app, navigate }: { app: AppInfo; navigate: Navigate }) {
  const [expanded, setExpanded] = useState(false);
  const action = useMutation({
    mutationFn: appsClient.update,
    onError: (error) =>
      showToast({ variant: 'error', title: '无法更改应用', description: errorMessage(error) }),
  });
  const view = app.primary ?? app.views[0]?.id;
  const badges = [
    app.views.length ? '页面' : '',
    app.skills ? 'Skill' : '',
    app.servers ? 'MCP' : '',
  ].filter(Boolean);
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-card bg-fill text-ink-2">
          {app.icon ? (
            <img alt="" className="size-6" src={app.icon} />
          ) : (
            <Blocks className="size-5" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium">{app.name}</h2>
          <p className="truncate text-xs text-ink-3">
            {app.version} · {badges.join(' / ')}
          </p>
        </div>
        {view && app.enabled && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate({ page: 'application', id: app.id, view })}
          >
            打开
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={'管理' + app.name}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDown className={cn('size-4', expanded && 'rotate-180')} />
        </Button>
        <Switch
          disabled={action.isPending}
          checked={app.enabled}
          aria-label={'启用' + app.name}
          onCheckedChange={(enabled) =>
            action.mutate({ id: app.id, action: enabled ? 'enable' : 'disable' })
          }
        />
      </div>
      {expanded && (
        <div className="mt-4 grid gap-3 rounded-card bg-fill px-4 py-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span>允许 Agent 使用</span>
            <Switch
              disabled={action.isPending}
              checked={app.agent}
              aria-label="允许 Agent 使用"
              onCheckedChange={(enabled) =>
                action.mutate({ id: app.id, action: enabled ? 'agentOn' : 'agentOff' })
              }
            />
          </div>
          {app.permissions.map((name) => (
            <div className="flex items-center justify-between gap-2" key={name}>
              <span className="break-all">{app.labels[name] ?? name}</span>
              <Switch
                aria-label={app.labels[name] ?? name}
                disabled={action.isPending}
                checked={app.grants.includes(name)}
                onCheckedChange={(enabled) =>
                  action.mutate({
                    id: app.id,
                    action: enabled ? 'allow' : 'revoke',
                    permission: name,
                  })
                }
              />
            </div>
          ))}
          <div className="text-xs text-ink-3">
            <div>
              {app.id} · {app.backend ? '本机后端' : '应用包'}
            </div>
            <div className="mt-1 break-all font-mono">签名指纹 {app.publisher}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            {app.previous && (
              <Button
                variant="ghost"
                size="sm"
                disabled={action.isPending}
                onClick={() => action.mutate({ id: app.id, action: 'rollback' })}
              >
                <RotateCcw />
                恢复上一版
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="text-danger"
              disabled={action.isPending}
              onClick={() => action.mutate({ id: app.id, action: 'uninstall' })}
            >
              <Trash2 />
              卸载
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

export default function AppsPage({ navigate }: { navigate: Navigate }) {
  const list = useApps();
  const install = useMutation({
    mutationFn: () => appsClient.install(),
    onError: (error) =>
      showToast({ variant: 'error', title: '安装失败', description: errorMessage(error) }),
  });
  return (
    <section className="h-full overflow-y-auto text-ink">
      <div className="mx-auto max-w-3xl px-6 py-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold">应用</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild size="sm" variant="ghost">
              <a
                href="https://github.com/Chang-Yo/Dela-Apps/releases/latest"
                rel="noreferrer"
                target="_blank"
              >
                获取应用
                <ExternalLink />
              </a>
            </Button>
            <Button size="sm" disabled={install.isPending} onClick={() => install.mutate()}>
              {install.isPending ? <Spinner /> : <PackagePlus />}从本地安装
            </Button>
          </div>
        </header>
        {list.isLoading ? (
          <Spinner />
        ) : list.error ? (
          <p className="mt-8 text-sm text-danger">{errorMessage(list.error)}</p>
        ) : !list.data?.length ? (
          <div className="flex flex-col items-center gap-2 py-24 text-ink-3">
            <Blocks className="mb-2 size-8" strokeWidth={1.5} />
            <p className="font-medium text-ink">还没有安装应用</p>
            <p className="text-sm">下载后选择一个或多个可信的 .delaapp 文件进行安装。</p>
          </div>
        ) : (
          <>
            <ul className="mt-4">
              {list.data.map((app) => (
                <AppRow key={app.id} app={app} navigate={navigate} />
              ))}
            </ul>
            <p className="mt-3 text-xs leading-relaxed text-ink-3">
              在「自定义导航」中选择要显示的入口。权限开关仅控制 Dela
              接口，本机代码仍能以你的身份访问文件和网络。
            </p>
          </>
        )}
      </div>
    </section>
  );
}
