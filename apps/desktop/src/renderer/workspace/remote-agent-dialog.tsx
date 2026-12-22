import { useState } from 'react';
import { useSessions } from '../../modules/chat/view';
import { useNavigationStore } from '../navigation/view';
import { Button } from '@kynthos/ui/Button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@kynthos/ui/Dialog';
import { Spinner } from '@kynthos/ui/Spinner';
import { ErrorText } from '@kynthos/ui/ErrorText';
import { errorMessage } from '@dela-agent/platform/contract';
import { workspaceClient, useWorkspaceStore } from '../../modules/workspace/view';

export function RemoteAgentDialog() {
  const prompt = useSessions((state) => state.prompt);
  return prompt ? <ConnectionDialog key={prompt.projectId} {...prompt} /> : null;
}

function ConnectionDialog({
  projectId,
  groupId,
  create,
}: {
  projectId: string;
  groupId?: string;
  create?: boolean;
}) {
  const state = useSessions((s) => s.remote[projectId]);
  const project = useWorkspaceStore((s) =>
    s.workspace.entries.find((item) => item.id === projectId),
  );
  const connected = Boolean(state?.connectionId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => useSessions.setState({ prompt: null });
  const newChat = () => {
    close();
    void useNavigationStore.getState().newChat(projectId, groupId);
  };
  async function toggle() {
    setBusy(true);
    setError('');
    try {
      const next = await workspaceClient.remoteAgent({
        projectId,
        action: connected ? 'disconnect' : 'connect',
      });
      useSessions.getState().setRemote(next);
      if (connected) close();
      else if (next.configured && create) newChat();
      else if (next.configured) close();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent hasCloseButton={false} className="max-w-md max-h-9/10">
        <DialogTitle>{connected ? '远程 Agent 已连接' : '连接远程 Agent'}</DialogTitle>
        <DialogDescription className="break-all">
          {project?.name} · {project?.path}
        </DialogDescription>
        <div className="space-y-2 text-sm leading-relaxed text-ink-2">
          {!connected && (
            <p>
              首次连接会在 Linux x64 或 arm64 服务器上安装并启动后台进程。默认使用
              <code>~/.dela-agent</code>
              。共享主目录需另行指定节点本地目录。升级前会在服务器备份会话和模型配置。
            </p>
          )}
          <p>
            任务使用服务器的模型和 SSH 账号权限，可以修改文件。断开或关闭 Dela
            后任务仍会继续，可能产生模型费用。
          </p>
          <p>
            本机只保存会话索引。断开后会清除聊天内容和未发送的草稿，重新连接即可查看服务器上的记录。
          </p>
          {connected && !state?.configured && (
            <p className="break-all">
              请在服务器的 <code>{state?.config}</code>{' '}
              配置模型，完成后断开再连接。本机密钥不会上传。
            </p>
          )}
        </div>
        {error && <ErrorText>{error}</ErrorText>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={close}>
            关闭
          </Button>
          <Button
            variant={connected ? 'secondary' : 'primary'}
            disabled={busy}
            onClick={() => void toggle()}
          >
            {busy && <Spinner />}
            {connected ? '断开连接' : create ? '连接并新建对话' : '连接'}
          </Button>
          {connected && state?.configured && (
            <Button disabled={busy} onClick={newChat}>
              新建对话
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
