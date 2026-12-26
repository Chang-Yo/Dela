import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../../../core/protocol/contract';
import { Button } from '../../../ui/button';
import { InfoTip } from '../../../ui/info-tip';
import { Input } from '../../../ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select';
import { ErrorText } from '../../../ui/error-text';
import { Spinner } from '../../../ui/spinner';
import { showToast } from '../../../ui/toast';
import { agentProxySchema, type AgentProxy } from '../contract';
import { settingsClient } from './client';
import { SettingRow } from './SettingRow';
import { SettingsGroup } from './SettingsGroup';

const proxyModes = { off: '关闭', auto: '自动检测', manual: '手动设置' };

export function AgentProxySetting() {
  const queryClient = useQueryClient();
  const queryKey = ['settings', 'agentProxy'];
  const saved = useQuery({ queryKey, queryFn: () => settingsClient.agentProxy() });
  const [draft, setDraft] = useState<AgentProxy | null>(null);
  const save = useMutation({
    mutationFn: (proxy: AgentProxy) => settingsClient.setAgentProxy(proxy),
    onSuccess: (proxy) => {
      queryClient.setQueryData(queryKey, proxy);
      void queryClient.invalidateQueries({ queryKey: ['capabilities', 'listMcpServers'] });
      setDraft(null);
    },
    onError: (cause) => {
      showToast({ variant: 'error', title: '代理保存失败', description: errorMessage(cause) });
    },
  });
  if (saved.error) return <ErrorText>{errorMessage(saved.error)}</ErrorText>;
  if (!saved.data) return <Spinner />;
  const current = saved.data;
  const { mode, url } = draft ?? current;
  const parsed = agentProxySchema.safeParse({ mode, url });
  const changed = mode !== current.mode || url !== current.url;
  return (
    <SettingsGroup title="Agent 代理" settingId="agent-proxy">
      <SettingRow
        settingId="agent-proxy-mode"
        title={
          <span className="inline-flex items-center gap-1">
            代理模式
            <InfoTip label="Agent 代理说明" align="start" side="bottom">
              <div className="grid gap-2">
                <p>
                  开启后，模型请求、联网搜索、网页读取、文档解析、MCP 和 Agent
                  启动的本地命令使用代理。
                </p>
                <p>本机服务直连。内置校园和邮件脚本、手动打开的终端、SSH 远端命令沿用原设置。</p>
                {mode === 'auto' && (
                  <p>
                    自动检测支持 HTTP 和 HTTPS。本地命令和本地 MCP 按协议使用代理，无法按网址分流。
                  </p>
                )}
                {mode === 'manual' && <p>代理连接失败时，请求会停止，不会改为直连。</p>}
                <p>保存后对新请求和新命令生效。</p>
              </div>
            </InfoTip>
          </span>
        }
        description={mode === 'auto' && '跟随系统代理，无代理时直连。'}
      >
        <Select
          disabled={save.isPending}
          value={mode}
          onValueChange={(value) => setDraft({ ...current, mode: value as AgentProxy['mode'] })}
        >
          <SelectTrigger aria-label="代理模式" className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(proxyModes).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>
      {mode === 'manual' && (
        <div className="grid gap-2 pt-3 last:pb-3">
          <label className="grid gap-2 text-sm">
            <span className="flex flex-wrap items-baseline gap-x-2">
              代理地址
              <span className="text-xs text-ink-3">仅使用可信的 HTTP 或 HTTPS 代理</span>
            </span>
            <Input
              autoComplete="off"
              disabled={save.isPending}
              placeholder="http://127.0.0.1:7890"
              spellCheck={false}
              value={url}
              onChange={(event) => setDraft({ mode, url: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && changed && parsed.success) save.mutate(parsed.data);
              }}
            />
          </label>
          {url && parsed.error && (
            <ErrorText>地址无效，请检查端口并去掉账号、密码和路径。</ErrorText>
          )}
        </div>
      )}
      {changed && (
        <div className="flex flex-wrap items-center justify-end gap-2 py-3">
          <span className="mr-auto text-xs text-ink-3">保存后将重连 MCP</span>
          <Button
            size="sm"
            variant="ghost"
            disabled={save.isPending}
            onClick={() => setDraft(null)}
          >
            取消
          </Button>
          <Button
            size="sm"
            disabled={save.isPending || !parsed.success}
            onClick={() => parsed.success && save.mutate(parsed.data)}
          >
            {save.isPending ? '保存中…' : '保存'}
          </Button>
        </div>
      )}
    </SettingsGroup>
  );
}
