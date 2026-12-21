// 只有这个入口知道样例地址。桌面通过工作区提供相同的读写操作。
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@dela-agent/ui/button';
import { FileText, X } from 'lucide-react';
import {
  createDocumentDrafts,
  EditorProvider,
  TextDocument,
  Lightbox,
  Toaster,
} from '../src/browser';

const id = 'notes.md';
async function note(input?: { text: string; revision: string }) {
  const response = await fetch(
    '/__dela_note',
    input
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain', 'X-Dela-Revision': input.revision },
          body: input.text,
        }
      : {},
  );
  const text = await response.text();
  if (!response.ok) throw new Error(text);
  return text;
}

const drafts = createDocumentDrafts({
  read: async () => JSON.parse(await note()),
  saveNote: note,
});

function Sample() {
  const [open, setOpen] = useState(true);
  return (
    <main className="mx-auto flex h-dvh max-w-5xl flex-col bg-surface font-sans text-ink">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4 text-sm">
        <FileText className="size-4 text-ink-3" />
        <span className="font-medium">{id}</span>
        <span className="flex-1 text-xs text-ink-3">本地样例</span>
        {open && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="关闭文件"
            title="关闭文件"
            onClick={async () => {
              if (await drafts.getState().close(id)) setOpen(false);
            }}
          >
            <X />
          </Button>
        )}
      </header>
      {open ? (
        <EditorProvider value={{ drafts }}>
          <TextDocument entryId={id} groupId="sample" />
        </EditorProvider>
      ) : (
        <div className="grid flex-1 place-items-center">
          <Button onClick={() => setOpen(true)}>重新打开 notes.md</Button>
        </div>
      )}
      <Lightbox />
      <Toaster />
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Sample />);
