import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FileText } from 'lucide-react';
import { Input } from '@kynthos/ui/Input';
import { FileInput } from '@kynthos/ui/FileInput';
import { Item } from '@kynthos/ui/Item';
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
          <FileInput
            label="本地资料"
            isLabelHidden
            isMultiple
            placeholder="选择文件"
            removeLabel="清空所选文件"
            size="sm"
            accept=".md,.txt"
            className="w-44"
            value={items}
            onChange={(next) => {
              setItems(next ?? []);
              setSelection(undefined);
              setQuery('');
              setOpen(true);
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
            <Item
              key={items.indexOf(file)}
              label={file.name}
              isSelected={selection?.name === file.name}
              className="h-8 [&_[data-slot=item-start]]:pointer-events-none"
              startContent={<FileText aria-hidden className="size-4" />}
              onClick={() => void pick(String(items.indexOf(file)))}
            />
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
