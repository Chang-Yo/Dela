// 单项目试点按用户操作连接。关掉窗口不会取消远程任务，重新打开后从服务器读取结果。
import { useState } from 'react';
import { RefreshCw, Square } from 'lucide-react';
import { Button } from '@dela/ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@dela/ui/dialog';
import { Spinner } from '@dela/ui/spinner';
import { ErrorText } from '../../../ui/error-text';
import { Textarea } from '../../../ui/textarea';
import { errorMessage } from '@dela/platform/contract';
import { workspaceClient } from '../../../modules/workspace/view';
import type { RemoteAgentRequest, RemoteAgentState } from '../../../modules/workspace/contract';

export function RemoteAgentDialog({
  projectId,
  projectPath,
  onClose,
}: {
  projectId: string;
  projectPath: string;
  onClose: () => void;
}) {
  const [state, setState] = useState<RemoteAgentState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const current = state?.current;
  async function run(action: RemoteAgentRequest['action']) {
    setBusy(true);
    setError('');
    try {
      const next = await workspaceClient.remoteAgent({ projectId, action });
      setState(next);
      if (action.kind === 'start') setText('');
    } catch (cause) {
      setError(
        errorMessage(cause) +
          (action.kind === 'start' ? ' 请先重新连接查看任务，确认后再发送。' : ''),
      );
      if (action.kind === 'start') setState(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="lg" scroll>
        <DialogTitle>远程 Agent</DialogTitle>
        <DialogDescription className="break-all">{projectPath}</DialogDescription>
        {!state ? (
          <div className="space-y-2 text-sm leading-relaxed text-ink-2">
            <p>
              首次连接会在服务器的 <code>~/.dela-agent</code> 安装并启动后台进程。需要 Linux x64 或
              arm64。
            </p>
            <p>
              任务使用服务器的模型和 SSH
              账号权限，可以修改文件。关闭窗口或断网后任务会继续，可能产生模型费用。
            </p>
            <p>本机只保存会话索引，查看结果需要连接服务器。</p>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 text-sm">
              <span>
                {current?.running
                  ? '任务运行中'
                  : state.reused
                    ? '已连接到现有进程'
                    : '远程进程已启动'}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void run(current ? { kind: 'open', sessionId: current.id } : { kind: 'connect' })
                }
              >
                <RefreshCw />
                刷新
              </Button>
            </div>
            {!state.configured && (
              <p className="break-words text-sm text-ink-2">
                请在服务器的 <code className="break-all">{state.config}</code>{' '}
                配置模型，再点刷新。本机密钥不会上传。
              </p>
            )}
            {current && (
              <div className="space-y-2">
                <select
                  className="w-full truncate rounded-control bg-field px-2 py-1.5 text-sm"
                  aria-label="远程会话"
                  disabled={busy}
                  value={current.id}
                  onChange={(event) => void run({ kind: 'open', sessionId: event.target.value })}
                >
                  {state.sessions.map((session) => (
                    <option key={session.id} value={session.id}>
                      {session.title || '新任务'}
                    </option>
                  ))}
                </select>
                {current.reply && (
                  <p className="max-h-52 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">
                    {current.reply}
                  </p>
                )}
              </div>
            )}
            {state.configured && !current?.running && (
              <Textarea
                aria-label="新任务"
                rows={3}
                disabled={busy}
                maxLength={20000}
                placeholder="给这个远程项目新建一个任务…"
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            )}
          </>
        )}
        {error && <ErrorText>{error}</ErrorText>}
        <DialogFooter>
          {busy && <Spinner />}
          <Button variant="ghost" onClick={onClose}>
            关闭
          </Button>
          {!state ? (
            <Button disabled={busy} onClick={() => void run({ kind: 'connect' })}>
              {busy ? '正在连接…' : '连接并按需安装'}
            </Button>
          ) : current?.running ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void run({ kind: 'stop', sessionId: current.id })}
            >
              <Square />
              停止任务
            </Button>
          ) : (
            state.configured && (
              <Button
                disabled={busy || !text.trim()}
                onClick={() => void run({ kind: 'start', text })}
              >
                在远端运行
              </Button>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
