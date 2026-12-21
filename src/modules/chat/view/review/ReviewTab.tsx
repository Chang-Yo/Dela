// 改动审阅标签的分发：轮次单文件 diff（数据冻结，读一次）与未提交改动聚合审阅
// （按请求时点重算，手动刷新）共用一个标签类型，载荷由 tab-id 区分。
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileCode2, TriangleAlert } from 'lucide-react';
import { diffStatOf } from '@dela-agent/platform/protocol/diff';
import { PanelHeader } from '@dela-agent/ui/panel-header';
import { parseRemoteSession } from '@dela-agent/platform/protocol/agent';
import { useSessions } from '../sessions';
import { agentClient } from '../client';
import { parseReviewTabId } from './tab-id';
import { UncommittedReview } from './UncommittedReview';
import { Centered, STATUS_TEXT, basenameOf, dirnameOf } from './view-utils';
import { DiffScroller, PatchDiffView } from './pierre-diff';
import { errorMessage } from '@dela-agent/platform/contract';
import type { TabId } from '@dela-agent/workbench/layout';

export function ReviewTab({ tabId }: { tabId: TabId; groupId: string }) {
  const target = parseReviewTabId(tabId);
  const remote = parseRemoteSession(target?.sessionId);
  const connected = useSessions((s) => remote && s.remote[remote.projectId]?.connectionId);
  if (remote && !connected)
    return (
      <Shell>
        <Centered>远程项目已断开，重新连接后可查看改动。</Centered>
      </Shell>
    );
  if (target?.kind === 'uncommitted')
    return <UncommittedReview key={target.sessionId} sessionId={target.sessionId} />;
  if (target?.kind === 'turn')
    return (
      <TurnFileReview path={target.path} sessionId={target.sessionId} turnId={target.turnId} />
    );
  return (
    <Shell>
      <Centered>无效的审阅标签</Centered>
    </Shell>
  );
}

/** 轮次单文件审阅：冻结记录写后不变，只读一次；记录被清理或无此文件时给出原因。 */
function TurnFileReview({
  sessionId,
  turnId,
  path,
}: {
  sessionId: string;
  turnId: string;
  path: string;
}) {
  const { data: detail, error } = useQuery({
    queryKey: ['chat', 'turn-file-change', sessionId, turnId, path],
    queryFn: () => agentClient['read-turn-file-change']({ sessionId, turnId, path }),
    staleTime: Infinity,
    gcTime: parseRemoteSession(sessionId) ? 0 : undefined,
  });

  if (error)
    return (
      <Shell>
        <Centered>
          <TriangleAlert aria-hidden className="size-4 text-ink-3" />
          {errorMessage(error)}
        </Centered>
      </Shell>
    );
  if (!detail)
    return (
      <Shell>
        <Centered role="status">正在读取变更…</Centered>
      </Shell>
    );

  const stat = diffStatOf(detail.patch);
  return (
    <Shell>
      <PanelHeader>
        <FileCode2 aria-hidden className="size-4 shrink-0 text-ink-3" />
        <span className="shrink-0 text-sm font-medium">{basenameOf(detail.path)}</span>
        <span className="min-w-0 truncate text-xs text-ink-3" title={detail.path}>
          {dirnameOf(detail.path)}
        </span>
        <span className="shrink-0 text-xs text-ink-3">· {STATUS_TEXT[detail.status]}</span>
        <span className="ml-auto flex shrink-0 gap-1.5 font-mono text-xs">
          {stat && stat.added > 0 && <span className="text-success">+{stat.added}</span>}
          {stat && stat.deleted > 0 && <span className="text-danger">-{stat.deleted}</span>}
        </span>
      </PanelHeader>
      {detail.note && (
        <p className="flex shrink-0 items-start gap-1.5 border-b border-line px-3 py-1.5 text-xs leading-5 text-ink-3">
          <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
          {detail.note}
        </p>
      )}
      {detail.patch ? (
        <DiffScroller>
          <PatchDiffView patch={detail.patch} />
        </DiffScroller>
      ) : (
        <Centered>此文件没有可展示的文本差异</Centered>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <section aria-label="改动审阅" className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      {children}
    </section>
  );
}
