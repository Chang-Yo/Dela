import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { MarkdownOutline } from './DocumentOutline';
import { Copy, Pencil, WrapText } from 'lucide-react';
import { EditorView } from '@codemirror/view';
import { DocumentFind } from './DocumentFind';

import { Button } from '../../../ui/button';
import { showToast } from '../../../ui/toast';
import { parseRemoteNodeId, noteAssetUrl } from '../../workspace/contract';
import { workspaceClient } from '../../workspace/view';
import { DocumentToolbar } from './DocumentToolbar';
import { DropdownMenuItem } from '../../../ui/dropdown-menu';
import { MarkdownPreview } from './MarkdownPreview';
import { useEditorSettings } from './editor-settings';
import { useContentLoader } from './loader';
import { TextEditor, markdownImageInsert } from './TextEditor';
import {
  documentScrollOf,
  documentViewKey,
  rememberDocumentView,
  useDocumentViews,
} from './view-memory';
import { hasUnsavedText, useDocumentDrafts } from './drafts';
import { Spinner } from '../../../ui/spinner';
import { ConfirmDialog } from '../../../ui/dialog';
import { errorMessage } from '../../../core/protocol/contract';
import { formatByName } from '../../../core/protocol/files';
import { InlineButton } from '../../../ui/inline-button';
import type { DocumentContent } from '../../../core/protocol/workbench';

const imageInsert = (entryId: string) =>
  markdownImageInsert(
    async (file) => {
      if (!window.dela) throw new Error('仅桌面应用支持插入本地图片');
      return workspaceClient.saveNoteImage({
        id: entryId,
        name: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
      });
    },
    (cause) =>
      showToast({ variant: 'error', title: '插入图片失败', description: errorMessage(cause) }),
  );

export function TextDocument({
  entryId,
  groupId,
  initialContent,
}: {
  entryId: string;
  groupId: string;
  initialContent?: DocumentContent;
}) {
  const { onEdit, saveAsNewFile, openDocument, documentShortcut } = useContentLoader();
  const [editor, setEditor] = useState<EditorView | null>(null);
  const scrollKey = documentViewKey(`document:${entryId}`, groupId);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const { load, edit, save } = useDocumentDrafts.getState();
  const draft = useDocumentDrafts((state) => state.drafts[entryId]);
  const [error, setError] = useState<string | null>(null);
  const [confirmReload, setConfirmReload] = useState(false);
  const [focusOnEdit, setFocusOnEdit] = useState(false);
  const mode = useDocumentViews((state) => state.views[scrollKey]?.mode ?? 'preview');
  const sourcePreview = mode === 'source-preview';
  const pendingLine = useDocumentViews((state) => state.views[scrollKey]?.pendingLine);
  useEffect(() => {
    if (!editor || !pendingLine) return;
    const { doc } = editor.state;
    const line = doc.line(Math.min(doc.lines, pendingLine));
    editor.dispatch({
      selection: { anchor: line.from, head: editor.state.readOnly ? line.to : line.from },
      effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
    });
    if (editor.state.readOnly) editor.focus();
    rememberDocumentView(scrollKey, { pendingLine: undefined });
  }, [editor, pendingLine, scrollKey]);

  const changeMode = (next: typeof mode, focusEditor = true) => {
    if (sourcePreview && next === 'source' && editor) {
      editor.dispatch({ selection: { anchor: editor.state.selection.main.from } });
    }
    setFocusOnEdit(focusEditor && next === 'source');
    rememberDocumentView(scrollKey, { mode: next });
  };
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || documentShortcut?.(event, groupId) !== 'toggle-document-mode')
      return;
    if (draft?.content.format !== 'text' && draft?.content.format !== 'markdown') return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
    const find = target?.closest('[data-slot="document-find"]');
    if (!find && target?.closest('input, textarea')) return;
    event.preventDefault();
    if (event.repeat) return;
    // 切换模式会重建替换框，提前把焦点交还查找框。
    find?.querySelector('input')?.focus();
    changeMode(mode === 'preview' ? 'source' : 'preview', !find);
  });
  const wordWrap = useEditorSettings((state) => state.wordWrap);
  const reload = (mode: 'refresh' | 'discard') => {
    setError(null);
    void load(entryId, mode).catch((cause) => setError(errorMessage(cause)));
  };

  useEffect(() => {
    void load(entryId, 'open', initialContent).catch((cause) => setError(errorMessage(cause)));
    // 窗口重新聚焦时更新外部修改，但不覆盖尚未保存的草稿。
    const refresh = () => {
      const current = useDocumentDrafts.getState().drafts[entryId];
      if (current && (current.saving || hasUnsavedText(current))) return;
      reload('refresh');
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [entryId, load, initialContent]);

  if (!draft)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6 text-sm text-ink-3">
        {error ? (
          <div role="alert" className="min-w-0">
            <p className="break-words">{error}</p>
            <Button variant="ghost" onClick={() => reload('refresh')}>
              重试
            </Button>
          </div>
        ) : (
          <>
            <Spinner className="mr-2" />
            正在打开…
          </>
        )}
      </div>
    );

  if (draft.content.format !== 'markdown' && draft.content.format !== 'text')
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-sm text-ink-3">
        <p>“{draft.content.title}”不是 UTF-8 文本，或超过 50 MB，无法在应用内打开。</p>
        <Button
          variant="secondary"
          onClick={() =>
            void workspaceClient.openFile(entryId).catch((cause) =>
              showToast({
                variant: 'error',
                title: '打开失败',
                description: errorMessage(cause),
              }),
            )
          }
        >
          用默认程序打开
        </Button>
      </div>
    );
  const markdown = draft.content.format === 'markdown';
  const readOnly = draft.content.readOnly === true || draft.content.truncated === true;
  const preview = mode === 'preview';
  const changeText = (text: string) => {
    if (sourcePreview) return;
    onEdit?.(entryId);
    edit(entryId, text);
  };
  const initialScroll = (scroller: HTMLElement) => documentScrollOf(scrollKey, scroller, mode);
  const onScroll = (top: number, fraction: number) =>
    rememberDocumentView(scrollKey, { scroll: { top, fraction, mode } });
  const dirty = hasUnsavedText(draft);
  const requestReload = () => {
    if (dirty) setConfirmReload(true);
    else reload('refresh');
  };
  const openInFolder = () => {
    if (window.dela)
      void workspaceClient.openLocal(entryId).catch((cause) =>
        showToast({
          variant: 'error',
          title: '打开所在文件夹失败',
          description: errorMessage(cause),
        }),
      );
  };

  return (
    <section
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      aria-label={`文件：${draft.content.title}`}
    >
      <DocumentToolbar
        items={markdown && preview ? <MarkdownOutline rootRef={previewRef} /> : undefined}
        find={
          <DocumentFind
            groupId={groupId}
            root={markdown && preview ? previewRef : undefined}
            editor={markdown && preview ? null : editor}
            canReplace={!readOnly && !sourcePreview}
            replaceBlocked={preview}
          />
        }
        mode={mode}
        onModeChange={changeMode}
        status={
          <span
            role="status"
            aria-live="polite"
            className="truncate text-xs text-ink-3 empty:hidden"
          >
            {draft.saving
              ? '保存中…'
              : dirty
                ? '未保存'
                : readOnly || sourcePreview
                  ? '只读'
                  : null}
          </span>
        }
        onOpenInFolder={
          parseRemoteNodeId(entryId) || entryId.startsWith('source:') ? undefined : openInFolder
        }
        onReload={requestReload}
        tools={
          <>
            <Button
              size="icon-sm"
              variant="ghost"
              title="复制全文"
              aria-label="复制全文"
              onClick={() =>
                void navigator.clipboard.writeText(draft.text).catch((cause) =>
                  showToast({
                    variant: 'error',
                    title: '复制失败',
                    description: errorMessage(cause),
                  }),
                )
              }
            >
              <Copy />
            </Button>
            {sourcePreview && !readOnly && (
              <Button
                size="icon-sm"
                variant="ghost"
                title="编辑源码"
                aria-label="编辑源码"
                onClick={() => changeMode('source')}
              >
                <Pencil />
              </Button>
            )}
            {(!markdown || !preview) && (
              <Button
                size="icon-sm"
                variant={wordWrap ? 'secondary' : 'ghost'}
                title="自动换行"
                aria-label="自动换行"
                aria-pressed={wordWrap}
                onClick={() => useEditorSettings.getState().toggleWordWrap()}
              >
                <WrapText />
              </Button>
            )}
          </>
        }
      >
        {draft.content.dueAt && (
          <DropdownMenuItem disabled>
            截止 {new Date(draft.content.dueAt).toLocaleString('zh-CN')}
          </DropdownMenuItem>
        )}
      </DocumentToolbar>
      {(error || draft.error) && (
        <div role="alert" className="shrink-0 break-words border-b px-4 py-2 text-xs text-danger">
          {error ?? draft.error}
          {error && (
            <InlineButton className="ml-3" onClick={requestReload}>
              重试
            </InlineButton>
          )}
          {draft.error && (
            <>
              <InlineButton className="ml-3" onClick={() => void save(entryId)}>
                重试保存
              </InlineButton>
              {saveAsNewFile && !parseRemoteNodeId(entryId) && (
                <InlineButton className="ml-3" onClick={() => saveAsNewFile?.(entryId, draft.text)}>
                  另存为新文件
                </InlineButton>
              )}
            </>
          )}
        </div>
      )}
      {draft.content.truncated && (
        <p className="shrink-0 border-b px-4 py-2 text-xs text-ink-3">
          文件超过 1 MB，这里只读显示开头部分。要编辑完整内容请用外部编辑器打开。
        </p>
      )}
      {preview && markdown ? (
        <MarkdownPreview
          scrollerRef={previewRef}
          text={draft.text}
          onChange={readOnly ? undefined : changeText}
          viewKey={scrollKey}
          onOpenFile={async (href, fragment) => {
            const id = await workspaceClient.resolveDocumentLink({ id: entryId, href });
            const group = id === entryId ? groupId : openDocument?.(id);
            if (group && fragment !== undefined && formatByName(href) === 'markdown') {
              const key = documentViewKey(`document:${id}`, group);
              rememberDocumentView(key, { mode: 'preview', pendingHeading: fragment });
            }
          }}
          resolveImage={(src) => noteAssetUrl(entryId, src)}
          initialScroll={initialScroll}
          onScroll={onScroll}
        />
      ) : (
        <TextEditor
          onView={setEditor}
          value={draft.text}
          filename={draft.content.title}
          editorStateKey={scrollKey}
          initialScroll={initialScroll}
          readOnly={readOnly || mode !== 'source'}
          focusOnEdit={focusOnEdit}
          ariaLabel={mode === 'source' ? '文件编辑器' : '文件只读预览'}
          extensions={markdown && !readOnly ? [imageInsert(entryId)] : []}
          onChange={changeText}
          onSave={() => {
            if (!sourcePreview) void save(entryId);
          }}
          onScroll={onScroll}
        />
      )}
      <ConfirmDialog
        confirmLabel="重新载入"
        description="重新载入会抛弃当前未保存的草稿，是否继续？"
        destructive
        onConfirm={() => {
          setConfirmReload(false);
          reload('discard');
        }}
        onOpenChange={setConfirmReload}
        open={confirmReload}
        title="重新载入"
      />
    </section>
  );
}
