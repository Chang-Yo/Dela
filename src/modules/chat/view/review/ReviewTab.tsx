// 改动审阅标签的分发：轮次单文件 diff（数据冻结，读一次）与未提交改动聚合审阅
// （按请求时点重算，手动刷新）共用一个标签类型，载荷由 tab-id 区分。
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Columns2, Rows2, TriangleAlert } from 'lucide-react';
import { diffStatOf } from '../../../../core/protocol/diff';
import { DiffStat } from '../../../../ui/agent/diff-stat';
import { Button } from '../../../../ui/button';
import { PanelHeader } from '../../../../ui/panel-header';
import { Tooltip } from '../../../../ui/tooltip';
import { agentClient } from '../client';
import { parseReviewTabId } from './tab-id';
import { UncommittedReview } from './UncommittedReview';
import { Centered, ReviewFileIcon, STATUS_TEXT, basenameOf, dirnameOf } from './view-utils';
import { DiffScroller, ReviewDiffView, type DiffViewStyle } from './pierre-diff';
import { errorMessage } from '../../../../core/protocol/contract';
import type { TabId } from '../../../../core/protocol/workbench';

export function ReviewTab({ tabId }: { tabId: TabId; groupId: string }) {
  const target = parseReviewTabId(tabId);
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
  const [diffStyle, setDiffStyle] = useState<DiffViewStyle>('unified');
  const { data: detail, error } = useQuery({
    queryKey: ['chat', 'turn-file-change', sessionId, turnId, path],
    queryFn: () => agentClient['read-turn-file-change']({ sessionId, turnId, path }),
    staleTime: Infinity,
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

  const stat = detail.stat ?? diffStatOf(detail.patch);
  const canRenderDiff = Boolean(
    detail.patch || (detail.textDiff && (detail.before !== null || detail.after !== null)),
  );
  return (
    <Shell>
      <PanelHeader className="px-3" size="sm">
        <ReviewFileIcon path={detail.path} />
        <span className="shrink-0 text-sm font-medium text-ink">
          {detail.oldPath
            ? `${basenameOf(detail.oldPath)} → ${basenameOf(detail.path)}`
            : basenameOf(detail.path)}
        </span>
        <span className="min-w-0 truncate text-xs text-ink-3" title={detail.path}>
          {dirnameOf(detail.path)}
        </span>
        <span className="shrink-0 text-xs text-ink-3">· {STATUS_TEXT[detail.status]}</span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {stat && <DiffStat counts={stat} hideZero />}
          {canRenderDiff && (
            <Tooltip content={diffStyle === 'unified' ? '切换为分栏对比' : '切换为统一视图'}>
              <Button
                aria-label={diffStyle === 'unified' ? '切换为分栏对比' : '切换为统一视图'}
                onClick={() => setDiffStyle((mode) => (mode === 'unified' ? 'split' : 'unified'))}
                size="icon-sm"
                variant="ghost"
              >
                {diffStyle === 'unified' ? <Columns2 /> : <Rows2 />}
              </Button>
            </Tooltip>
          )}
        </div>
      </PanelHeader>
      {detail.note && (
        <p className="flex shrink-0 items-start gap-1.5 border-b border-line bg-inset px-3 py-1.5 text-xs leading-5 text-ink-3">
          <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
          {detail.note}
        </p>
      )}
      {canRenderDiff ? (
        <DiffScroller>
          <ReviewDiffView
            after={detail.after}
            before={detail.before}
            diffStyle={diffStyle}
            oldPath={detail.oldPath}
            path={detail.path}
            patch={detail.patch}
          />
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
