import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { MarkdownOutline } from './DocumentOutline';
import { Copy, WrapText } from 'lucide-react';
import { EditorView } from '@codemirror/view';
import { DocumentFind } from './DocumentFind';

import { Button } from '@kynthos/ui/Button';
import { showToast } from '@dela-internal/components/toaster';
import { DocumentToolbar } from './DocumentToolbar';
import { DropdownMenuItem } from '@kynthos/ui/DropdownMenu';
import { MarkdownPreview } from './MarkdownPreview';
import { useEditorSettings } from './editor-settings';
import { useEditorHost, type EditorHost } from './host';
import { TextEditor, markdownImageInsert } from './TextEditor';
import {
  documentScrollOf,
  documentViewKey,
  rememberDocumentView,
  useDocumentViews,
} from './view-memory';
import { hasUnsavedText } from './drafts';
import { Spinner } from '@kynthos/ui/Spinner';
import { AlertDialog } from '@kynthos/ui/AlertDialog';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@kynthos/ui/Dialog';
import { errorMessage } from '@dela-agent/platform/contract';
import { formatByName, TEXT_FILE_MAX_MB } from '@dela-agent/platform/protocol/files';
import { InlineButton } from '@kynthos/ui/InlineButton';
import type { EditorDocument } from './drafts';

const imageInsert = (entryId: string, insert: NonNullable<EditorHost['saveImage']>) =>
  markdownImageInsert(
    (file) => insert(entryId, file),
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
  initialContent?: EditorDocument;
}) {
  const {
    drafts: useDocumentDrafts,
    onEdit,
    saveAsNewFile,
    openDocument,
    documentShortcut,
    openFile,
    openLocal,
    isRemote,
    resolveDocumentLink,
    resolveImage,
    saveImage,
  } = useEditorHost();
  const [editor, setEditor] = useState<EditorView | null>(null);
  const scrollKey = documentViewKey(`document:${entryId}`, groupId);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const { load, edit, save } = useDocumentDrafts.getState();
  const draft = useDocumentDrafts((state) => state.drafts[entryId]);
  const [error, setError] = useState<string | null>(null);
  const [disk, setDisk] = useState<{ id: string; text: string } | null>(null);
  const [confirmReload, setConfirmReload] = useState(false);
  const [focusOnEdit, setFocusOnEdit] = useState(false);
  const large = draft?.content.large === true;
  const readOnly = draft?.content.readOnly === true || draft?.content.truncated === true;
  const canChangeMode = !large || !readOnly;
  const savedMode = useDocumentViews((state) => state.views[scrollKey]?.mode ?? 'preview');
  const pendingLine = useDocumentViews((state) => state.views[scrollKey]?.pendingLine);
  const mode = pendingLine && !large ? 'source' : savedMode;
  useEffect(() => {
    if (!editor || !pendingLine) return;
    const { doc } = editor.state;
    const line = doc.line(Math.min(doc.lines, pendingLine));
    editor.dispatch({
      selection: { anchor: line.from, head: editor.state.readOnly ? line.to : line.from },
      effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
    });
    editor.focus();
    rememberDocumentView(scrollKey, { mode, pendingLine: undefined });
  }, [editor, pendingLine, scrollKey, mode]);

  const changeMode = (next: typeof mode, focusEditor = true) => {
    setFocusOnEdit(focusEditor && next === 'source');
    rememberDocumentView(scrollKey, { mode: next, pendingLine: undefined });
  };
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || documentShortcut?.(event, groupId) !== 'toggle-document-mode')
      return;
    if (draft?.content.format !== 'text' && draft?.content.format !== 'markdown') return;
    if (!canChangeMode) return;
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
        <p>
          “{draft.content.title}”不是 UTF-8 文本，或超过 {TEXT_FILE_MAX_MB} MB，无法在应用内打开。
        </p>
        {openFile && (
          <Button
            variant="secondary"
            onClick={() =>
              void openFile(entryId).catch((cause) =>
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
        )}
      </div>
    );
  const markdown = draft.content.format === 'markdown';
  const preview = mode === 'preview';
  const markdownPreview = markdown && preview && !large;
  const readOnlyLabel = draft.content.truncated ? '只读 · 仅显示开头' : readOnly ? '只读' : null;
  const copyLabel = draft.error
    ? '复制草稿'
    : draft.content.truncated
      ? '复制已显示内容'
      : '复制全文';
  const changeText = (text: string) => {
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
    if (openLocal)
      void openLocal(entryId).catch((cause) =>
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
        items={markdownPreview ? <MarkdownOutline rootRef={previewRef} /> : undefined}
        find={
          <DocumentFind
            groupId={groupId}
            root={markdownPreview ? previewRef : undefined}
            editor={markdownPreview ? null : editor}
            canReplace={!readOnly}
            replaceBlocked={preview}
          />
        }
        mode={mode}
        plainText={large}
        onModeChange={canChangeMode ? changeMode : undefined}
        status={
          <span
            role="status"
            aria-live="polite"
            className="truncate text-xs text-ink-3 empty:hidden"
          >
            {draft.saving ? '保存中…' : dirty ? '未保存' : readOnlyLabel}
          </span>
        }
        onOpenInFolder={
          !openLocal || isRemote?.(entryId) || entryId.startsWith('source:')
            ? undefined
            : openInFolder
        }
        onReload={requestReload}
        tools={
          <>
            <Button
              size="icon-sm"
              variant="ghost"
              title={copyLabel}
              aria-label={copyLabel}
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
            {!markdownPreview && (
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
              <InlineButton
                className="ml-3"
                onClick={async () => {
                  try {
                    const { text, truncated } = await useDocumentDrafts
                      .getState()
                      .readVersion(entryId);
                    if (text === undefined || truncated) throw new Error('无法完整读取文件。');
                    setDisk({ id: entryId, text });
                  } catch (cause) {
                    showToast({
                      variant: 'error',
                      title: '读取文件失败',
                      description: errorMessage(cause),
                    });
                  }
                }}
              >
                查看文件版本
              </InlineButton>
              <InlineButton className="ml-3" onClick={() => void save(entryId)}>
                重试保存
              </InlineButton>
              {saveAsNewFile && !isRemote?.(entryId) && (
                <InlineButton className="ml-3" onClick={() => saveAsNewFile?.(entryId, draft.text)}>
                  另存为新文件
                </InlineButton>
              )}
            </>
          )}
        </div>
      )}
      {markdownPreview ? (
        <MarkdownPreview
          scrollerRef={previewRef}
          text={draft.text}
          onChange={readOnly ? undefined : changeText}
          viewKey={scrollKey}
          onOpenFile={
            resolveDocumentLink &&
            (async (href, fragment) => {
              const id = await resolveDocumentLink({ id: entryId, href });
              const group = id === entryId ? groupId : openDocument?.(id);
              if (group && fragment !== undefined && formatByName(href) === 'markdown') {
                const key = documentViewKey(`document:${id}`, group);
                rememberDocumentView(key, { mode: 'preview', pendingHeading: fragment });
              }
            })
          }
          resolveImage={(src) => resolveImage?.(entryId, src) ?? null}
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
          readOnly={readOnly || preview}
          disableHighlighting={draft.content.disableHighlighting}
          focusOnEdit={focusOnEdit}
          ariaLabel={readOnly || preview ? '文件只读预览' : '文件编辑器'}
          extensions={markdown && !readOnly && saveImage ? [imageInsert(entryId, saveImage)] : []}
          onChange={changeText}
          onSave={() => void save(entryId)}
          onScroll={onScroll}
        />
      )}
      <Dialog
        open={disk?.id === entryId}
        onOpenChange={(open) => {
          if (!open) setDisk(null);
        }}
      >
        <DialogContent closeLabel="关闭">
          <DialogHeader>
            <DialogTitle>文件版本</DialogTitle>
          </DialogHeader>
          <DialogDescription>
            这里是刚读取的 {draft.content.title}，关闭后可继续编辑你的草稿。
          </DialogDescription>
          <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap break-words text-sm">
            {disk?.id === entryId ? disk.text : null}
          </pre>
        </DialogContent>
      </Dialog>
      <AlertDialog
        actionLabel="重新载入"
        cancelLabel="取消"
        description="重新载入会抛弃当前未保存的草稿，是否继续？"
        actionVariant="danger"
        onAction={() => {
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
