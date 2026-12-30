// 改动审阅标签的分发：轮次多文件审阅（冻结记录）与未提交改动审阅共用 MultiFileDiffView。
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../../../../core/protocol/contract';
import type { TabId } from '../../../../core/protocol/workbench';
import { friendlyError } from '../../../../ui/lib/friendly-error';
import { agentClient } from '../client';
import { MultiFileDiffView } from './MultiFileDiffView';
import { parseReviewTabId, useTurnReviewFocus } from './tab-id';
import { UncommittedReview } from './UncommittedReview';
import { Centered } from './view-utils';

export function ReviewTab({ tabId }: { tabId: TabId; groupId: string }) {
  const target = parseReviewTabId(tabId);
  if (target?.kind === 'uncommitted')
    return <UncommittedReview key={target.sessionId} sessionId={target.sessionId} />;
  if (target?.kind === 'turn')
    return (
      <TurnReview
        initialPath={target.path}
        key={`${target.sessionId}:${target.turnId}`}
        sessionId={target.sessionId}
        turnId={target.turnId}
      />
    );
  return (
    <section aria-label="改动审阅" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Centered>无效的审阅标签</Centered>
    </section>
  );
}

/** 冻结轮次的多文件审阅：同一轮的所有改动在同一标签内垂直折叠展开。 */
function TurnReview({
  sessionId,
  turnId,
  initialPath,
}: {
  sessionId: string;
  turnId: string;
  initialPath?: string;
}) {
  const focusTarget = useTurnReviewFocus(sessionId, turnId);
  const {
    data: turn,
    error,
    isLoading,
  } = useQuery({
    queryKey: ['chat', 'turn-changes', sessionId, turnId, true],
    queryFn: () => agentClient['read-turn-changes']({ sessionId, turnId, includeStats: true }),
    staleTime: Infinity,
  });

  return (
    <MultiFileDiffView
      detailQueryKey={(file) => ['chat', 'turn-file-change', sessionId, turnId, file.path]}
      emptyText="本轮没有可审阅的文件改动"
      error={error ? friendlyError(errorMessage(error)) : null}
      files={turn?.files ?? []}
      focusTarget={focusTarget}
      initialPath={initialPath}
      loadDetail={(file) =>
        agentClient['read-turn-file-change']({ sessionId, turnId, path: file.path })
      }
      loading={isLoading}
      sessionId={sessionId}
      subtitleTitle={turn?.cwd}
      title="本轮改动"
      warnings={turn?.warnings ?? []}
    />
  );
}
