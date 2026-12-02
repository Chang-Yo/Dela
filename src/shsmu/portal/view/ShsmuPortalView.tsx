import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Compass } from 'lucide-react';
import { createClient, errorMessage } from '../../../core/protocol/contract';
import type { Navigate } from '../../../app/module';
import { Button } from '../../../ui/button';
import { Card } from '../../../ui/card';
import { DesktopOnlyNotice } from '../../../ui/desktop-only-notice';
import { Spinner } from '../../../ui/spinner';
import { showToast } from '../../../ui/toast';
import { shsmuPortalContract } from '../contract';

const client = createClient(shsmuPortalContract, window.dela?.bridge);

export function ShsmuPortalView(_props: { navigate: Navigate }) {
  if (!window.dela) {
    return (
      <DesktopOnlyNotice
        description="这些入口会用系统浏览器打开，仅在 Dela 桌面端提供。"
        title="交医服务入口仅在 Dela 桌面端可用"
      />
    );
  }
  return <DesktopShsmuPortalView />;
}

function DesktopShsmuPortalView() {
  const query = useQuery({
    queryKey: ['shsmu-portal', 'links'],
    queryFn: () => client.list(),
    staleTime: Infinity,
  });

  const open = async (id: string) => {
    try {
      const result = await client.open({ id });
      if (!result.ok) {
        showToast({ variant: 'error', title: '打开失败', description: result.error ?? '未知错误' });
      }
    } catch (error) {
      showToast({ variant: 'error', title: '打开失败', description: errorMessage(error) });
    }
  };

  if (query.isPending) {
    return (
      <div className="grid h-full place-items-center">
        <Spinner />
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="grid h-full place-items-center px-6 text-sm text-ink-3">
        {errorMessage(query.error)}
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <header className="border-b border-line px-4 py-3">
        <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <Compass className="size-4 text-ink-3" />
          交医服务
        </h1>
        <p className="mt-1 text-xs text-ink-3">
          常用入口用系统浏览器打开。需要登录的服务会跳转到交大统一身份认证。
        </p>
      </header>
      <div className="grid gap-3 p-4 md:grid-cols-2">
        {query.data.map((link) => (
          <Card className="flex items-start gap-3" key={link.id} variant="surface">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{link.title}</p>
              <p className="mt-1 text-xs leading-relaxed text-ink-3">{link.description}</p>
              <p className="mt-1 truncate text-xs text-ink-3/70">{link.url}</p>
            </div>
            <Button
              aria-label={`打开${link.title}`}
              onClick={() => void open(link.id)}
              size="icon-sm"
              variant="ghost"
            >
              <ArrowUpRight className="size-4" />
            </Button>
          </Card>
        ))}
      </div>
    </div>
  );
}
