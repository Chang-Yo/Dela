import { useContext, useState, type RefObject } from 'react';
import { PdfActions, useSelectionAction } from './pdf-actions';
import { SelectionFloat, type SelectionTarget } from '@dela-internal/components/selection-float';
import { CommentFloatAction } from '@dela-internal/components/comment-float';
import type { SelectionContext } from '@dela-agent/platform/protocol/selection';

import { HighlightButton } from './HighlightButton';
import type { PdfSelection, PdfMarkTone, PdfMarkStyle } from './pdf-selection';

function acceptPdfSelection(
  selection: Selection | null,
  root: HTMLElement,
): SelectionTarget | null {
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  const start = range.startContainer.parentElement?.closest('.textLayer');
  const end = range.endContainer.parentElement?.closest('.textLayer');
  const quote = selection.toString().trim();
  return quote && start && end && root.contains(start) && root.contains(end)
    ? { range, quote }
    : null;
}

export function PdfSelectionActions({
  rootRef,
  selection,
  title,
  entryId,
  disabled,
  onHighlight,
}: {
  rootRef: RefObject<HTMLDivElement | null>;
  selection: PdfSelection | null;
  title: string;
  entryId?: string;
  disabled: boolean;
  onHighlight: (selection: PdfSelection, tone: PdfMarkTone, style: PdfMarkStyle) => Promise<void>;
}) {
  const [menu, setMenu] = useState<{
    target: SelectionTarget;
    kind: 'highlight' | 'moment';
  } | null>(null);
  const [mark, setMark] = useState<{ tone: PdfMarkTone; style: PdfMarkStyle }>({
    tone: 'yellow',
    style: 'block',
  });
  const action = useSelectionAction(entryId);
  const { MomentActions } = useContext(PdfActions);
  const [panel, setPanel] = useState<{
    id: string;
    quote: string;
    context: SelectionContext;
  } | null>(null);
  return (
    <>
      <SelectionFloat rootRef={rootRef} accept={acceptPdfSelection}>
        {(target, { editing, setEditing, close }) => (
          <div data-float-body className="flex items-center divide-x divide-line">
            {!editing && (
              <HighlightButton
                {...mark}
                open={menu?.target === target && menu.kind === 'highlight'}
                onOpenChange={(open) => setMenu(open ? { target, kind: 'highlight' } : null)}
                disabled={disabled || !selection || selection.text !== target.quote}
                onChange={(tone, style) => setMark({ tone, style })}
                onApply={(tone, style) => {
                  if (selection)
                    void onHighlight(selection, tone, style)
                      .then(close)
                      .catch(() => {});
                }}
              />
            )}
            {MomentActions && (
              <MomentActions
                open={menu?.target === target && menu.kind === 'moment'}
                onOpenChange={(open) => setMenu(open ? { target, kind: 'moment' } : null)}
                target={{ entryId }}
                quote={target.quote}
                source={`${title} · 第 ${target.range.startContainer.parentElement?.closest<HTMLElement>('[data-page-number]')?.dataset.pageNumber ?? 1} 页`}
                editing={editing}
                onEditingChange={setEditing}
                onDone={close}
              />
            )}
            {action && !editing && (
              <CommentFloatAction
                disabled={!selection?.context || selection.text !== target.quote}
                onClick={() => {
                  if (selection?.context) {
                    setPanel({
                      id: crypto.randomUUID(),
                      quote: target.quote,
                      context: selection.context,
                    });
                    close();
                  }
                }}
              >
                <action.Icon className="@max-[320px]:hidden" />
                {action.label}
              </CommentFloatAction>
            )}
          </div>
        )}
      </SelectionFloat>
      {action && panel && (
        <action.Panel
          key={panel.id}
          title={title}
          selection={panel.quote}
          context={panel.context}
          entryId={entryId}
          onClose={() => setPanel(null)}
        />
      )}
    </>
  );
}
