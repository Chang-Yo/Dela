// 未提交改动聚合审阅：基于 MultiFileDiffView 展示工作区相对 Git HEAD 的全部变更。
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../../../../core/protocol/contract';
import { friendlyError } from '../../../../ui/lib/friendly-error';
import { chatClient } from '../client';
import { MultiFileDiffView } from './MultiFileDiffView';

const REASON_TEXT = {
  'not-git': '此目录不是 Git 仓库',
  'git-unavailable': '未找到 Git 命令，无法读取改动',
} as const;

export function UncommittedReview({ sessionId }: { sessionId: string }) {
  const queryClient = useQueryClient();
  const changes = useQuery({
    queryKey: ['chat', 'uncommitted', sessionId],
    queryFn: () => {
      queryClient.removeQueries({ queryKey: ['chat', 'uncommitted-file', sessionId] });
      return chatClient.readUncommittedChanges(sessionId);
    },
    gcTime: 0,
  });

  const busy = changes.isFetching;
  const summary = busy ? undefined : changes.data;
  const unavailable = summary && !summary.available;
  const emptyText = unavailable
    ? REASON_TEXT[summary.reason ?? 'not-git']
    : summary && summary.warnings.length > 0
      ? '无法确认工作区是否存在未提交的改动'
      : '工作区没有未提交的改动';

  return (
    <MultiFileDiffView
      branch={summary?.branch}
      busy={busy}
      detailQueryKey={(file) => ['chat', 'uncommitted-file', sessionId, file.path, file.oldPath]}
      emptyText={emptyText}
      error={changes.error && !busy ? friendlyError(errorMessage(changes.error)) : null}
      files={summary?.available ? summary.files : []}
      loadDetail={(file) =>
        chatClient.readUncommittedFileChange({
          sessionId,
          path: file.path,
          ...(file.oldPath ? { oldPath: file.oldPath } : {}),
        })
      }
      loading={!summary && !changes.error}
      onRefresh={() => void changes.refetch()}
      sessionId={sessionId}
      subtitleTitle={summary?.repositoryRoot ?? undefined}
      title="工作区改动"
      warnings={summary?.warnings ?? []}
    />
  );
}
