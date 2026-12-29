import type { WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { defineModule } from '../../app/module';
import { emit, hostPorts } from '../../core/ports';
import { implement } from '../../core/protocol/contract';
import { readSetting, writeSetting, registerSettingsSearch } from '../../modules/settings';
import { workspaceProjects } from '../../modules/workspace';
import { workspaceContract } from '../../modules/workspace/contract';
import { panContract, type PanResult, type PanState, type PanUploadConfirmation } from './contract';
import { connectPan } from './main/api';
import { synchronize } from './main/sync';

export const panModule = (() => {
  let controller: AbortController | null = null;
  let message = '';
  let startupPending = false;
  const autoPull = () => readSetting('pan-auto-pull') !== '0';
  let confirmation: PanUploadConfirmation | null = null;
  let uploadAnswer: ((accept: boolean) => void) | null = null;
  let completed: PanResult | null = null;
  const state = (): PanState => ({
    busy: controller !== null,
    message,
    confirmation,
    result: completed,
  });
  const publish = () => emit(panContract, 'state', state());
  const run = async (
    direction: 'upload' | 'pull',
    projectId?: string,
    automatic = false,
  ): Promise<PanResult> => {
    if (controller) throw new Error('已有云盘任务正在进行');
    const sender = hostPorts().workspaceClient() as WebContents | null;
    if (!sender) throw new Error('请在 Dela 窗口中操作');
    const abort = new AbortController();
    controller = abort;
    completed = null;
    let proceeded = direction !== 'upload';
    const result: PanResult = {
      uploaded: 0,
      downloaded: 0,
      imported: 0,
      skipped: 0,
      issues: [],
      cancelled: false,
    };
    try {
      message = '准备云盘同步';
      publish();
      if (direction === 'upload') {
        const project = workspaceProjects.local().find((item) => item.id === projectId);
        if (!project) throw new Error('只支持本地项目上传');
        confirmation = { id: randomUUID(), name: project.name, path: project.path };
        message = '等待确认上传';
        const response = new Promise<boolean>((resolve) => {
          uploadAnswer = resolve;
        });
        const cancel = () => uploadAnswer?.(false);
        abort.signal.addEventListener('abort', cancel, { once: true });
        try {
          if (abort.signal.aborted) cancel();
          publish();
          proceeded = await response;
        } finally {
          abort.signal.removeEventListener('abort', cancel);
          confirmation = null;
          uploadAnswer = null;
        }
        if (!proceeded) {
          result.cancelled = true;
          return result;
        }
      }
      message = '连接交大云盘';
      publish();
      const client = await connectPan(sender, abort.signal, !automatic);
      await synchronize(
        client,
        direction,
        projectId,
        abort.signal,
        result,
        (next) => {
          message = next;
          publish();
        },
        automatic,
      );
    } catch (error) {
      if (abort.signal.aborted) result.cancelled = true;
      else result.issues.push(error instanceof Error ? error.message : '云盘操作失败');
    } finally {
      controller = null;
      message = '';
      confirmation = null;
      uploadAnswer = null;
      completed = !automatic && (proceeded || result.issues.length) ? result : null;
      publish();
      emit(workspaceContract, 'changed', [hostPorts().paths.storage()]);
    }
    return result;
  };
  return defineModule({
    id: 'pan',
    start() {
      startupPending = true;
      return () => controller?.abort();
    },
    register() {
      registerSettingsSearch({
        id: 'pan',
        section: 'workspaceStorage',
        title: '启动时自动拉取云盘项目',
        keywords: ['云盘', '同步', '启动', '自动', '拉取', 'cloud'],
      });
    },
    ipc: implement(panContract, {
      state,
      upload: (id) => run('upload', id),
      pull: (id) => run('pull', id),
      fetch: () => run('pull'),
      confirmUpload: ({ confirmationId, accept }) => {
        if (!confirmation || confirmation.id !== confirmationId || !uploadAnswer)
          throw new Error('这次上传确认已结束');
        uploadAnswer(accept);
        uploadAnswer = null;
      },
      dismissResult: () => {
        completed = null;
        publish();
      },
      autoPull,
      setAutoPull: (enabled) => {
        writeSetting('pan-auto-pull', enabled ? '1' : '0');
        return enabled;
      },
      autoFetch: () => {
        if (!startupPending) return null;
        startupPending = false;
        if (!autoPull() || controller) return null;
        return run('pull', undefined, true);
      },
      cancel: () => {
        controller?.abort();
      },
    }),
  });
})();
