import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FileText } from 'lucide-react';
import { Input } from '@dela-agent/ui/input';
import { Button } from '@dela-agent/ui/button';
import { createLibrary } from '../src';
import './style.css';

const { Panel } = createLibrary([]);
const rootId = 'personal';

function LibraryPreview() {
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<File[]>([]);
  const [selection, setSelection] = useState<{ name: string; text: string }>();
  const files = items.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const pick = async (index: string) => {
    const file = items[Number(index)];
    if (file) setSelection({ name: file.name, text: await file.text() });
  };
  return (
    <main className="flex min-h-screen flex-col bg-surface text-sm text-ink sm:flex-row">
      <aside className="border-b border-line bg-page pb-4 sm:w-72 sm:shrink-0 sm:border-r sm:border-b-0">
        <div className="flex items-center justify-between px-4 py-3">
          <h1 className="font-medium">资料</h1>
          <Button
            size="sm"
            variant="outline"
            onClick={() => document.querySelector<HTMLInputElement>('#files')?.click()}
          >
            选择文件
          </Button>
          <input
            hidden
            id="files"
            type="file"
            multiple
            accept=".md,.txt"
            onChange={(event) => {
              const next = Array.from(event.currentTarget.files ?? []);
              if (next.length) {
                setItems(next);
                setSelection(undefined);
                setQuery('');
                setOpen(true);
              }
            }}
          />
        </div>
        <div className="px-3 pb-2">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="筛选资料"
            aria-label="筛选资料"
          />
        </div>
        <Panel
          rootId={rootId}
          query={query}
          expanded={open ? [rootId] : []}
          onExpand={(_, value) => setOpen(value)}
          selected={selection?.name ?? null}
          onOpen={pick}
          onOpenToSide={pick}
          onLink={pick}
        >
          {files.map((file) => (
            <button
              type="button"
              key={items.indexOf(file)}
              aria-current={selection?.name === file.name ? 'page' : undefined}
              className="flex h-8 w-full items-center gap-2 rounded-control px-3 text-start hover:bg-hover aria-current:bg-selected"
              onClick={() => void pick(String(items.indexOf(file)))}
            >
              <FileText className="size-4 shrink-0" />
              <span className="truncate">{file.name}</span>
            </button>
          ))}
          {!files.length && (
            <p className="px-3 py-1 text-xs text-ink-3">
              {items.length ? '没有匹配的文件' : '尚未选择文件'}
            </p>
          )}
        </Panel>
      </aside>
      <section className="mx-auto w-full min-w-0 max-w-3xl flex-1 px-6 py-12">
        {selection ? (
          <>
            <h2 className="mb-4 break-all text-lg font-medium">{selection.name}</h2>
            <pre className="font-sans whitespace-pre-wrap break-words">{selection.text}</pre>
          </>
        ) : (
          <p className="text-ink-3">
            选择本机的 Markdown 或文本文件。预览仅在当前页面保留，刷新后清空。
          </p>
        )}
      </section>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<LibraryPreview />);
