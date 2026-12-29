import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { McpServerView } from '../../../../core/protocol/capabilities';
import { Button } from '../../../../ui/button';
import { Collapsible, CollapsibleChevron } from '../../../../ui/collapsible';
import { InfoTip } from '../../../../ui/info-tip';
import { Tooltip } from '../../../../ui/tooltip';
import { Switch } from '../../../../ui/switch';
import { cn } from '../../../../ui/lib/cn';
import { showToast } from '../../../../ui/toast';
import { SectionHeader } from '../SectionHeader';
import { SettingsGroup } from '../SettingsGroup';
import { mcpStatusBadge } from './mcp-logic';
import { McpFormDialog, type McpEditState } from './McpFormDialog';
import { ConfirmDialog } from '../../../../ui/dialog';
import { ErrorText } from '../../../../ui/error-text';
import { InlineConfirm } from '../../../../ui/inline-confirm';
import { Spinner } from '../../../../ui/spinner';
import { capabilitiesClient } from '../../../chat/view';
import { errorMessage } from '../../../../core/protocol/contract';

function McpServerRow({ server, children }: { server: McpServerView; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const badge = mcpStatusBadge(server.status, server.toolCount);
  const tools = server.tools ?? [];
  const available = tools.length > 0;
  const open = available && expanded;
  const name = server.builtin ?? server.name;
  const status =
    server.builtin && server.status === 'disconnected'
      ? (server.enabled ? '按需启动' : '已停用') + ' · ' + tools.length + ' 个工具'
      : badge.label;
  return (
    <li className="min-w-0 border-b py-3 last:border-0">
      <div className="flex items-center justify-between gap-4">
        <div className="grid min-w-0 flex-1 gap-1">
          <button
            type="button"
            className={cn(
              'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-control text-left',
              available && 'group cursor-pointer',
            )}
            disabled={!available}
            aria-expanded={available ? open : undefined}
            onClick={() => setExpanded(!expanded)}
          >
            <strong className="truncate text-sm">{name}</strong>
            {server.builtin && <span className="text-xs text-ink-3">{server.name}</span>}
            <span
              className="inline-flex items-center gap-1.5 text-xs text-ink-3 group-hover:text-ink"
              title={server.error ?? undefined}
            >
              {badge.spin ? (
                <Spinner className={badge.dotClass} size="xs" />
              ) : (
                <span className={cn('size-2 shrink-0 rounded-full', badge.dotClass)} />
              )}
              {status}
              {available && <CollapsibleChevron open={open} className="size-3.5" />}
            </span>
          </button>
          {(server.status === 'error' || server.status === 'needs-auth') && server.error && (
            <p className="text-xs text-danger" title={server.error}>
              {server.error}
            </p>
          )}
        </div>
        {children}
      </div>
      {available && (
        <Collapsible open={open}>
          <ul
            aria-label={name + '的工具'}
            className="mt-3 max-h-96 min-w-0 overflow-y-auto rounded-card border border-line bg-inset px-3"
          >
            {tools.map((tool) => (
              <li
                key={tool.name}
                className="grid min-w-0 gap-1 border-b border-line py-2.5 last:border-0"
              >
                <code className="wrap-anywhere font-mono text-sm font-medium text-ink">
                  {tool.name}
                </code>
                {tool.description && (
                  <p className="wrap-anywhere whitespace-pre-wrap text-xs leading-relaxed text-ink-2">
                    {tool.description}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Collapsible>
      )}
    </li>
  );
}

export function McpTab() {
  const queryClient = useQueryClient();
  // 仅在连接或等待浏览器授权期间轮询，切回设置页后仍能看到进度。
  const list = useQuery({
    queryKey: ['capabilities', 'listMcpServers'],
    queryFn: () => capabilitiesClient.listMcpServers(),
    enabled: Boolean(window.dela),
    refetchInterval: (query) =>
      query.state.data?.some(
        (view) => view.status === 'connecting' || view.status === 'authorizing',
      )
        ? 500
        : false,
  });
  const servers = list.data;
  const setServers = (views: McpServerView[] | undefined) =>
    queryClient.setQueryData(['capabilities', 'listMcpServers'], views);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<McpEditState>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [signOutConfirmId, setSignOutConfirmId] = useState<string | null>(null);

  const toggle = async (server: McpServerView, next: boolean) => {
    if (!window.dela || busy) return;
    setBusy(true);
    const previous = servers;
    setServers(
      (previous ?? []).map((view) => (view.id === server.id ? { ...view, enabled: next } : view)),
    );
    try {
      setServers(
        await capabilitiesClient.updateMcpServer({ id: server.id, patch: { enabled: next } }),
      );
    } catch (cause) {
      setServers(previous);
      showToast({ variant: 'error', title: '保存失败', description: errorMessage(cause) });
    }
    setBusy(false);
  };

  const run = async (
    id: string,
    action: 'refreshMcpServer' | 'signInMcpServer' | 'cancelMcpSignIn' | 'signOutMcpServer',
  ) => {
    if (!window.dela || busy) return;
    if (action === 'signInMcpServer') {
      setServers(
        servers?.map((view) =>
          view.id === id ? { ...view, status: 'authorizing', error: null } : view,
        ),
      );
    } else setBusy(true);
    try {
      setServers(await capabilitiesClient[action](id));
    } catch (cause) {
      void list.refetch();
      showToast({ variant: 'error', title: 'MCP 操作失败', description: errorMessage(cause) });
    }
    if (action !== 'signInMcpServer') setBusy(false);
  };

  const copyConfig = async (id: string) => {
    try {
      await navigator.clipboard.writeText(await capabilitiesClient.builtinMcpConfig(id));
      showToast({ variant: 'success', title: '已复制配置，请在 Magpie 的「JSON」页粘贴' });
    } catch (cause) {
      showToast({ variant: 'error', title: '复制失败', description: errorMessage(cause) });
    }
  };

  const remove = async (id: string) => {
    if (!window.dela || busy) return;
    setBusy(true);
    try {
      setServers(await capabilitiesClient.removeMcpServer(id));
      setConfirmId(null);
    } catch (cause) {
      // 删除失败也要让用户看到原因：关闭确认框，错误经 toast 提示。
      setConfirmId(null);
      showToast({ variant: 'error', title: '删除失败', description: errorMessage(cause) });
    }
    setBusy(false);
  };

  if (!window.dela) {
    return (
      <div className="grid gap-10">
        <SectionHeader title="MCP" />
        <p className="text-sm text-ink-3">MCP 管理仅在桌面端可用。</p>
      </div>
    );
  }

  const groups = [
    { title: '外部服务', items: servers?.filter((server) => !server.builtin) ?? [] },
    {
      title: '内置服务',
      items: servers?.filter((server) => server.builtin) ?? [],
      help: (
        <InfoTip label="内置服务说明" side="bottom" align="start">
          <div className="grid gap-2">
            <p>开关只影响 Dela。在 Magpie 的「MCP 服务器 → Agent 中已有」中选择要导入的服务。</p>
            <p>也可以点击服务右侧的复制按钮，在「新的 MCP 服务器」中粘贴 JSON。</p>
            <p>请只导入到可信的客户端。它可以使用当前登录账号，并将查询结果发送给模型服务商。</p>
          </div>
        </InfoTip>
      ),
    },
  ].filter((group) => group.items.length > 0);

  return (
    <div className="grid gap-10">
      <SectionHeader
        action={
          <Button onClick={() => setDialog({ mode: 'create' })} size="sm" variant="secondary">
            <Plus />
            添加服务器
          </Button>
        }
        title="MCP"
      />
      {servers?.length === 0 && (
        <SettingsGroup>
          <div className="grid gap-1 py-3.5">
            <span className="text-sm font-medium text-ink">还没有 MCP 服务器</span>
            <span className="text-xs leading-relaxed text-ink-3">
              支持本地命令（如 npx）启动的 stdio 服务器与 Streamable HTTP
              远程服务器，添加后自动连接并检测工具。
            </span>
          </div>
        </SettingsGroup>
      )}
      {groups.map((group) => (
        <SettingsGroup
          key={group.title}
          title={
            <span className="inline-flex items-center gap-1">
              {group.title} · {group.items.length}
              {group.help}
            </span>
          }
        >
          <ul className="grid">
            {group.items.map((server) => {
              const pending = server.status === 'authorizing';
              return (
                <McpServerRow server={server} key={server.id}>
                  <div className="flex shrink-0 items-center gap-1">
                    {pending ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void run(server.id, 'cancelMcpSignIn')}
                      >
                        取消登录
                      </Button>
                    ) : (
                      <>
                        {server.status === 'needs-auth' && (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() => void run(server.id, 'signInMcpServer')}
                          >
                            登录
                          </Button>
                        )}
                        {server.hasLogin &&
                          (signOutConfirmId === server.id ? (
                            <InlineConfirm
                              busy={busy}
                              confirmLabel="确认退出"
                              onCancel={() => setSignOutConfirmId(null)}
                              onConfirm={() => {
                                setSignOutConfirmId(null);
                                void run(server.id, 'signOutMcpServer');
                              }}
                            />
                          ) : (
                            <Tooltip content="清除此设备的登录凭据，服务商处的授权需另行撤销">
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => setSignOutConfirmId(server.id)}
                              >
                                退出登录
                              </Button>
                            </Tooltip>
                          ))}
                      </>
                    )}
                    <Switch
                      checked={server.enabled}
                      disabled={busy || pending}
                      aria-label={`启用 ${server.name}`}
                      onCheckedChange={(next) => void toggle(server, next)}
                    />
                    <Button
                      aria-label={`重连 ${server.name}`}
                      disabled={busy || pending || !server.enabled}
                      onClick={() => void run(server.id, 'refreshMcpServer')}
                      size="icon-sm"
                      variant="ghost"
                    >
                      <RefreshCw />
                    </Button>
                    {server.builtin ? (
                      <Tooltip content="复制 MCP 配置（JSON）">
                        <Button
                          aria-label={'复制 ' + server.name + ' 的 MCP 配置'}
                          size="icon-sm"
                          variant="ghost"
                          onClick={() => void copyConfig(server.id)}
                        >
                          <Copy />
                        </Button>
                      </Tooltip>
                    ) : (
                      <>
                        <Button
                          aria-label={`编辑 ${server.name}`}
                          disabled={busy || pending}
                          onClick={() => setDialog({ mode: 'edit', server })}
                          size="icon-sm"
                          variant="ghost"
                        >
                          <Pencil />
                        </Button>
                        <Button
                          aria-label={`删除 ${server.name}`}
                          disabled={busy || pending}
                          onClick={() => setConfirmId(server.id)}
                          size="icon-sm"
                          variant="ghost"
                        >
                          <Trash2 />
                        </Button>
                      </>
                    )}
                  </div>
                  <ConfirmDialog
                    confirmLabel={busy ? '删除中…' : '删除'}
                    description="将移除该服务器配置并断开连接，Agent 不再能使用它的工具。此操作不可撤销。"
                    destructive
                    busy={busy}
                    onConfirm={() => void remove(server.id)}
                    onOpenChange={(open) => !open && !busy && setConfirmId(null)}
                    open={confirmId === server.id}
                    title={`删除 ${server.name}？`}
                  />
                </McpServerRow>
              );
            })}
          </ul>
        </SettingsGroup>
      ))}
      {list.error && <ErrorText>{errorMessage(list.error)}</ErrorText>}
      {dialog && (
        <McpFormDialog editing={dialog} onClose={() => setDialog(null)} onSaved={setServers} />
      )}
    </div>
  );
}
