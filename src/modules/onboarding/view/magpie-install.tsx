import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, ExternalLink } from 'lucide-react';
import { useEffect } from 'react';
import { Button } from '../../../ui/button';
import { ErrorText } from '../../../ui/error-text';
import { Spinner } from '../../../ui/spinner';
import { browserClient } from '../../browser/view';
import { onboardingClient } from './client';

const MAGPIE_SITE = 'https://usemagpie.ai';
const magpieKey = ['onboarding', 'magpie-plugin'];

export function useMagpieInstall() {
  const queryClient = useQueryClient();
  const installing = useIsMutating({ mutationKey: magpieKey }) > 0;
  const status = useQuery({
    queryKey: magpieKey,
    queryFn: () => onboardingClient.magpiePluginStatus(),
    enabled: Boolean(window.dela) && !installing,
    refetchOnMount: 'always',
  });
  // 并排打开 Magpie 手动安装时，切回 Dela 只触发 focus，页面可见性没有变化。
  useEffect(() => {
    const refresh = () => void queryClient.refetchQueries({ queryKey: magpieKey });
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [queryClient]);
  const mutation = useMutation({
    mutationKey: magpieKey,
    mutationFn: () => onboardingClient.installMagpiePlugin(),
    onMutate: () => queryClient.cancelQueries({ queryKey: magpieKey }),
    onSuccess: (installed) => {
      queryClient.setQueryData(magpieKey, installed ? 'installed' : 'unavailable');
      void queryClient.invalidateQueries({ queryKey: magpieKey });
    },
  });
  const installed = !installing && !status.isError && status.data === 'installed';
  return { status, mutation, installing, installed };
}

type MagpieInstall = ReturnType<typeof useMagpieInstall>;

function MagpieDownloadButton() {
  return (
    <Button
      className="justify-self-start"
      size="sm"
      variant="outline"
      onClick={() => {
        if (window.dela) void browserClient.openExternal(MAGPIE_SITE);
        else window.open(MAGPIE_SITE, '_blank', 'noreferrer');
      }}
    >
      打开 usemagpie.ai
      <ExternalLink aria-hidden="true" />
    </Button>
  );
}

export function MagpieInstallButton({ install }: { install: MagpieInstall }) {
  const { status, mutation, installing } = install;
  const busy = installing || status.isFetching;
  if (install.installed) {
    return (
      <span className="flex h-7 items-center gap-1.5 text-xs text-ink-2">
        <Check className="size-4 text-success" />
        已安装
      </span>
    );
  }
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy || !window.dela}
      onClick={() => mutation.mutate()}
    >
      {busy ? <Spinner /> : <Download aria-hidden="true" />}
      {installing ? '安装中…' : status.isFetching ? '检测中…' : '安装插件'}
    </Button>
  );
}

export function MagpieInstallStatus({ install }: { install: MagpieInstall }) {
  const { status, mutation, installing, installed } = install;
  if (installed || installing) return null;
  if (mutation.isError) {
    return (
      <ErrorText>
        安装未完成。可在 Magpie 的「插件」页开启「国内镜像」后重试，或手动安装 magpie-agent-dela。
      </ErrorText>
    );
  }
  if (status.isError)
    return <ErrorText>无法检测插件状态，请在 Magpie 的「插件」页确认。</ErrorText>;
  if (status.data === 'unavailable') {
    return (
      <div className="grid gap-2">
        <ErrorText>
          未找到 Magpie。请先安装并打开它，或在「设置 → 命令行」中启用 magpie 命令。
        </ErrorText>
        <MagpieDownloadButton />
      </div>
    );
  }
  return null;
}
