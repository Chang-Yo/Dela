import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Prec } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { Code, Eye, FileWarning, Maximize2, Minimize2, Paperclip, Send, X } from 'lucide-react';
import { Button } from '../../../ui/button';
import { sheetUp } from '../../../ui/lib/motion';
import { cn } from '../../../ui/lib/cn';
import { errorMessage } from '../../../core/protocol/contract';
import { TextEditor } from '../../../modules/document/view';
import { MarkdownPreview } from '../../../modules/document/view';
import { showToast } from '../../../ui/toast';
import { replyPreviewMarkdown, SHUIYUAN_ORIGIN, uploadMarkdown } from './shuiyuan-format';
import { SHUIYUAN_HOST } from '../contract';
import { rememberUpload, useShuiyuan } from './store';
import { shuiyuanClient } from './use-shuiyuan';
import { Spinner } from '../../../ui/spinner';
import { Tooltip } from '../../../ui/tooltip';

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

type UploadItem = { key: string; name: string; error: string | null };

type ReplyComposerProps = {
  value: string;
  onChange: (text: string) => void;
  onSubmit: () => Promise<void>;
  onClose: () => void;
  placeholder: string;
  submitLabel: string;
  replyTarget: { postNumber: number; username: string } | null;
  onClearReplyTarget: () => void;
  isPrivateMessage?: boolean;
};

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.slice(Math.max(0, result.indexOf(',') + 1)));
    };
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

/** 同站图片走主进程带凭据的媒体代理，否则会被水源登录墙拦下；音视频附件不按图片显示。 */
function previewImageUrl(src: string, alt: string): string | null {
  if (/\|(?:video|audio)$/.test(alt)) return null;
  const url = src.startsWith('upload://') ? useShuiyuan.getState().uploads[src] : src;
  if (!url) return src;
  const parsed = new URL(url, SHUIYUAN_ORIGIN);
  return parsed.hostname === SHUIYUAN_HOST
    ? `dela-resource://shuiyuan/${parsed.pathname.slice(1)}${parsed.search}`
    : parsed.href;
}

export function ReplyComposer({
  value,
  onChange,
  onSubmit,
  onClose,
  placeholder,
  submitLabel,
  replyTarget,
  onClearReplyTarget,
  isPrivateMessage = false,
}: ReplyComposerProps) {
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const uploading = uploads.some((item) => !item.error);
  // 上传中不许收起：占位要靠编辑器视图替换回正文。
  const close = () => {
    if (!uploading) onClose();
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy || uploading || !value.trim()) return;
    setBusy(true);
    try {
      await onSubmit();
    } catch (reason) {
      showToast({ variant: 'error', title: '回复发送失败', description: errorMessage(reason) });
    }
    setBusy(false);
  };

  const editorView = () => {
    const dom = editorRef.current?.querySelector<HTMLElement>('.cm-editor');
    return dom ? EditorView.findFromDOM(dom) : null;
  };

  // 编辑器视图先于本组件 effect 建好；光标落到草稿末尾，接着上次写。
  useEffect(() => {
    const view = editorView();
    if (!view) return;
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    view.contentDOM.focus({ preventScroll: true });
  }, []);

  const insertBlock = (view: EditorView, text: string, at?: number) => {
    const pos = at ?? view.state.selection.main.head;
    const before = view.state.sliceDoc(Math.max(0, pos - 1), pos);
    const insert = `${pos > 0 && before !== '\n' ? '\n' : ''}${text}\n`;
    view.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length } });
  };

  /** 占位已被用户删掉时视为放弃这次插入（与水源网页端一致）；离开帖子后视图已销毁则作罢。 */
  const replacePlaceholder = (view: EditorView, placeholder: string, text: string) => {
    const at = view.dom.isConnected ? view.state.sliceDoc().indexOf(placeholder) : -1;
    if (at >= 0)
      view.dispatch({ changes: { from: at, to: at + placeholder.length, insert: text } });
  };

  // 先在落点写占位再串行上传：上传期间用户可以继续输入，附件仍落回原位置。
  const uploadFiles = async (view: EditorView, files: readonly File[], at?: number) => {
    if (files.length === 0) return;
    const queued: { file: File; key: string; placeholder: string }[] = [];
    for (const file of files) {
      const key = crypto.randomUUID();
      if (file.size > MAX_UPLOAD_BYTES) {
        setUploads((current) => [...current, { key, name: file.name, error: '附件超过 20MB' }]);
        continue;
      }
      const label = file.name.replace(/[[\]\n]/g, ' ');
      let placeholder = `[上传中：${label}…]()`;
      for (let n = 2; view.state.sliceDoc().includes(placeholder); n += 1) {
        placeholder = `[上传中：${label}（${n}）…]()`;
      }
      insertBlock(view, placeholder, queued.length === 0 ? at : undefined);
      setUploads((current) => [...current, { key, name: file.name, error: null }]);
      queued.push({ file, key, placeholder });
    }
    for (const { file, key, placeholder } of queued) {
      try {
        const upload = await shuiyuanClient.upload({
          fileName: file.name,
          base64: await readAsBase64(file),
        });
        if (upload.url) rememberUpload(upload.shortUrl, upload.url);
        replacePlaceholder(view, placeholder, uploadMarkdown(file, upload));
      } catch (reason) {
        replacePlaceholder(view, placeholder, '');
        showToast({ variant: 'error', title: '附件上传失败', description: errorMessage(reason) });
      }
      setUploads((current) => current.filter((item) => item.key !== key));
    }
  };

  // TextEditor 只在挂载时装配扩展；uploadFiles 只用到传入的视图与 setter，首次的闭包一直可用。
  const [editorExtensions] = useState(() => [
    // 回复里 Mod-s 不应等同发送（编辑器默认把它和 Mod-Enter 都接到 onSave）。
    Prec.highest(keymap.of([{ key: 'Mod-s', run: () => true }])),
    EditorView.domEventHandlers({
      paste: (event, view) => {
        const files = [...(event.clipboardData?.files ?? [])];
        if (files.length === 0) return false;
        event.preventDefault();
        void uploadFiles(view, files);
        return true;
      },
      drop: (event, view) => {
        const files = [...(event.dataTransfer?.files ?? [])];
        if (files.length === 0) return false;
        event.preventDefault();
        const at = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? undefined;
        void uploadFiles(view, files, at);
        return true;
      },
    }),
  ]);

  return (
    <form
      aria-label="回复"
      data-slot="sheet-content"
      className={cn(
        sheetUp,
        'z-drawer mx-auto flex w-full max-w-2xl flex-col rounded-t-window bg-surface shadow-overlay',
        maximized ? 'absolute inset-x-0 top-3 bottom-0' : 'relative h-[min(22rem,50%)] shrink-0',
      )}
      onKeyDown={(event) => {
        // 编辑器先消费的 Esc（关闭搜索面板、收拢多选区）不再收起卡片。
        if (preview && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault();
          void submit();
        }
        if (event.key === 'Escape' && !event.defaultPrevented) close();
      }}
      onSubmit={(e) => void submit(e)}
    >
      <div className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-5 max-md:pl-4">
        <span className="min-w-0 truncate text-sm font-medium tabular-nums">
          {replyTarget
            ? `回复 @${replyTarget.username} · 第 ${replyTarget.postNumber} 楼`
            : isPrivateMessage
              ? '回复私信'
              : '回复帖子'}
        </span>
        {replyTarget ? (
          <Tooltip content={isPrivateMessage ? '改为回复私信' : '改为回复帖子'}>
            <Button
              variant="ghost"
              size="icon-2xs"
              aria-label={isPrivateMessage ? '改为回复私信' : '改为回复帖子'}
              onClick={onClearReplyTarget}
            >
              <X />
            </Button>
          </Tooltip>
        ) : null}
        <div className="flex-1" />
        <Tooltip content={preview ? '编辑正文' : '预览'}>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={preview ? '编辑正文' : '预览'}
            aria-pressed={preview}
            onClick={() => setPreview(!preview)}
          >
            {preview ? <Code /> : <Eye />}
          </Button>
        </Tooltip>
        <Tooltip content={maximized ? '退出全屏' : '全屏书写'}>
          <Button
            aria-label={maximized ? '退出全屏' : '全屏书写'}
            onClick={() => setMaximized(!maximized)}
            size="icon-sm"
            variant="ghost"
          >
            {maximized ? (
              <Minimize2 aria-hidden="true" className="size-4" strokeWidth={1.8} />
            ) : (
              <Maximize2 aria-hidden="true" className="size-4" strokeWidth={1.8} />
            )}
          </Button>
        </Tooltip>
        <Tooltip content={uploading ? '附件上传中' : '收起（Esc），草稿保留'}>
          <span className="inline-flex">
            <Button
              aria-label="收起回复"
              disabled={uploading}
              onClick={close}
              size="icon-sm"
              variant="ghost"
            >
              <X aria-hidden="true" className="size-4" strokeWidth={1.8} />
            </Button>
          </span>
        </Tooltip>
      </div>
      {preview && (
        <MarkdownPreview
          text={replyPreviewMarkdown(value)}
          resolveImage={previewImageUrl}
          initialScroll={() => 0}
          onScroll={() => {}}
        />
      )}
      <div
        ref={editorRef}
        className={preview ? 'hidden' : 'flex min-h-0 flex-1 flex-col border-y border-line'}
      >
        <TextEditor
          alwaysWrap
          ariaLabel="回复编辑器"
          extensions={editorExtensions}
          lineNumbers={false}
          onChange={onChange}
          onSave={() => void submit()}
          onScroll={() => {}}
          placeholderText={placeholder}
          saveOnBlur={false}
          value={value}
        />
      </div>
      <div className="flex shrink-0 items-center gap-2 px-3 py-2">
        <Tooltip content="添加附件（也可粘贴或拖入）">
          <span className="inline-flex">
            <Button
              aria-label="添加附件"
              disabled={preview}
              onClick={() => fileInputRef.current?.click()}
              size="icon-sm"
              variant="ghost"
            >
              <Paperclip aria-hidden="true" className="size-4" strokeWidth={1.8} />
            </Button>
          </span>
        </Tooltip>
        <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto [scrollbar-width:none]">
          {uploads.map((item) => (
            <span
              className="flex shrink-0 items-center gap-1.5 rounded-control bg-inset px-2 py-1 text-xs text-ink-3"
              key={item.key}
            >
              {item.error ? (
                <FileWarning aria-hidden="true" className="size-3.5 shrink-0 text-danger" />
              ) : (
                <Spinner size="sm" className="shrink-0" />
              )}
              <span className="max-w-44 truncate">{item.name}</span>
              {item.error ? (
                <>
                  <span className="text-danger">{item.error}</span>
                  <button
                    aria-label={`移除 ${item.name}`}
                    className="grid size-4 shrink-0 place-items-center rounded transition-colors hover:text-ink"
                    onClick={() =>
                      setUploads((current) => current.filter((u) => u.key !== item.key))
                    }
                    type="button"
                  >
                    <X className="size-3" />
                  </button>
                </>
              ) : null}
            </span>
          ))}
        </div>
        <Tooltip content={uploading ? '附件上传中' : 'Ctrl/⌘ + Enter 发送'}>
          <span className="inline-flex">
            <Button disabled={busy || uploading || !value.trim()} size="sm" type="submit">
              {busy ? <Spinner /> : <Send aria-hidden="true" className="size-4" />}
              {busy ? '发送中…' : submitLabel}
            </Button>
          </span>
        </Tooltip>
      </div>
      <input
        aria-hidden="true"
        className="hidden"
        multiple
        onChange={(event) => {
          const view = editorView();
          if (view) void uploadFiles(view, [...(event.target.files ?? [])]);
          event.target.value = '';
        }}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />
    </form>
  );
}
