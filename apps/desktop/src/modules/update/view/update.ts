import { create } from 'zustand';
import { errorMessage } from '@dela-agent/platform/contract';
import { showToast } from '@dela-internal/components/toaster';
import type { UpdateReason, UpdateSnapshot, UpdateStep } from '../contract';
import { onUpdateEvent, updateClient } from './client';

interface UpdateView {
  status?: string;
  button?: { action: UpdateStep | 'openDownloadPage'; label: string };
  pending?: boolean;
}

const failures: Record<UpdateReason, string> = {
  'not-packaged': '开发版不支持更新',
  'platform-unsupported': '当前平台不支持更新',
  'feed-unavailable': '更新源不可用',
  'invalid-update': '校验失败',
  cancelled: '已取消',
  failed: '更新失败',
};

export function updateView({
  phase,
  version,
  progress,
  failedAt,
  reason,
}: UpdateSnapshot): UpdateView {
  switch (phase) {
    case 'idle':
      return { button: { action: 'check', label: '检查更新' } };
    case 'checking':
      return { status: '检查中…' };
    case 'up-to-date':
      return { status: '已是最新', button: { action: 'check', label: '检查更新' } };
    case 'available':
      return {
        status: version ? `新版本 ${version}` : '有更新',
        button: { action: 'download', label: '下载' },
        pending: true,
      };
    case 'downloading':
      return { status: progress >= 1 ? '校验中…' : '下载中…', pending: true };
    case 'ready':
      return { status: '已下载', button: { action: 'install', label: '安装' }, pending: true };
    case 'installing':
      return { status: '安装中…' };
    case 'unsupported':
      return { status: failures[reason ?? 'platform-unsupported'] };
    case 'error':
      if (failedAt === 'install')
        return { status: '安装失败', button: { action: 'openDownloadPage', label: '手动安装' } };
      return {
        status: failures[reason ?? 'failed'],
        button: { action: failedAt ?? 'check', label: '重试' },
      };
  }
}

interface UpdateState {
  snapshot: UpdateSnapshot | null;
  preparingInstall: boolean;
  dismissedVersion: string | null;
  beforeInstall: (() => Promise<void>) | null;
}

export const useUpdateState = create<UpdateState>(() => ({
  snapshot: null,
  preparingInstall: false,
  dismissedVersion: null,
  beforeInstall: null,
}));

function receive(snapshot: UpdateSnapshot) {
  const { snapshot: current, dismissedVersion } = useUpdateState.getState();
  if (current && snapshot.revision <= current.revision) return;
  useUpdateState.setState({
    snapshot,
    dismissedVersion: snapshot.phase === 'ready' ? null : dismissedVersion,
  });
  if (current?.phase === 'available' && snapshot.phase === 'downloading') {
    showToast({ variant: 'success', title: '已在后台下载更新' });
  }
  if (snapshot.failedAt === 'install') {
    showToast({ variant: 'error', title: '安装失败', description: '请手动安装' });
  }
}

export function startUpdateMirror() {
  if (!window.dela) return;
  if (window.dela.updatedOnLaunch) {
    showToast({ variant: 'success', title: `已更新至 ${window.dela.version}` });
  }
  onUpdateEvent('state', receive);
  void updateClient.state().then(receive, (error) => console.error('Update state failed', error));
}

export async function runUpdateAction(
  action: UpdateStep | 'openDownloadPage' | 'deferInstall',
): Promise<boolean> {
  const { preparingInstall, beforeInstall } = useUpdateState.getState();
  if (!window.dela || preparingInstall) return false;
  const install = action === 'install';
  if (install) useUpdateState.setState({ preparingInstall: true });
  try {
    if (install) await beforeInstall?.();
    const result = await updateClient[action]();
    if (!result) return true;
    receive(result);
    return result.phase !== 'error' && result.phase !== 'unsupported';
  } catch (error) {
    showToast({ variant: 'error', title: '更新失败', description: errorMessage(error) });
    return false;
  } finally {
    if (install) useUpdateState.setState({ preparingInstall: false });
  }
}
