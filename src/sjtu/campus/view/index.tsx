import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IdCard } from 'lucide-react';
import { defineView } from '../../../app/module';
import { createClient, errorMessage } from '../../../core/protocol/contract';
import { CredentialRow, DisconnectButton } from '../../../modules/settings/view';
import { Button } from '../../../ui/button';
import { showToast } from '../../../ui/toast';
import { campusContract } from '../contract';
import { SjtuMcpOnboardingStep } from './SjtuMcpOnboardingStep';

export const campusClient = createClient(campusContract, window.dela?.bridge);
export const campusCookiesKey = ['campus', 'hasCookies'];
// 需要随校园账号切换而丢弃的缓存，统一用这个前缀。
export const campusSessionKey = ['campus', 'session'];

function CampusCredential() {
  const queryClient = useQueryClient();
  const { data: saved, isError } = useQuery({
    queryKey: campusCookiesKey,
    queryFn: () => campusClient.hasCookies(),
  });
  const login = useMutation({
    mutationFn: async () => {
      const result = await campusClient.login();
      if (!result.ok) throw new Error(result.error);
    },
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: campusSessionKey });
      showToast({ variant: 'success', title: '校园登录成功' });
    },
    onError: (cause) =>
      showToast({ variant: 'error', title: '校园登录失败', description: errorMessage(cause) }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: campusCookiesKey }),
  });
  return (
    <CredentialRow
      connected={Boolean(saved)}
      icon={IdCard}
      name="校园登录（jAccount）"
      settingId="campus"
      status={isError ? '读取失败' : `${saved ? '已保存会话' : '未保存会话'} · 校园服务共用`}
    >
      <Button
        disabled={login.isPending}
        onClick={() => login.mutate()}
        size="sm"
        variant="secondary"
      >
        {login.isPending ? '登录中…' : saved ? '重新登录' : '登录'}
      </Button>
      {saved && (
        <DisconnectButton
          label="退出登录"
          title="退出校园登录？"
          description="清除 Dela 保存的校园登录 Cookie。下次使用校园服务时可能需要重新登录。已同步的数据和其他独立授权会保留。"
          disabled={login.isPending}
          onDisconnect={async () => {
            await campusClient.logout();
            queryClient.setQueryData(campusCookiesKey, false);
            queryClient.removeQueries({ queryKey: campusSessionKey });
          }}
        />
      )}
    </CredentialRow>
  );
}

export const campusView = defineView({
  pages: {},
  settings: { credentials: CampusCredential },
  onboarding: {
    component: SjtuMcpOnboardingStep,
    position: 'outro',
    since: 4,
    footer: 'SJTU-MCP 可独立于 Dela 运行',
  },
});
