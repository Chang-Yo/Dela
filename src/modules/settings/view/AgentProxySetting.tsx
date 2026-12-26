import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../../../core/protocol/contract';
import { Button } from '../../../ui/button';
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
        title="代理模式"
        description="用于模型、联网搜索、网页读取、文档解析、MCP 和 Agent 启动的本地命令。内置校园脚本、手动打开的终端和 SSH 远端命令沿用原设置。"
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
      {mode === 'auto' && (
        <p className="py-3 text-xs leading-relaxed text-ink-3">
          跟随系统的 HTTP 或 HTTPS 代理，无代理时直连。本地命令和本地 MCP
          只能按协议设置代理，无法逐个网址匹配系统规则。
        </p>
      )}
      {mode === 'manual' && (
        <div className="grid gap-2 py-3">
          <label className="grid gap-2 text-sm">
            代理地址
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
          {url && parsed.error ? (
            <ErrorText>请输入 HTTP 或 HTTPS 代理地址，去掉账号、密码和路径。</ErrorText>
          ) : (
            <p className="text-xs leading-relaxed text-ink-3">
              请使用可信的 HTTP 或 HTTPS 代理。访问本机服务时直连，代理故障时停止请求。
            </p>
          )}
        </div>
      )}
      {changed && (
        <div className="flex flex-wrap items-center justify-end gap-2 pb-3">
          <span className="mr-auto text-xs text-ink-3">
            保存后用于新请求和新命令，MCP 将重新连接。
          </span>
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
