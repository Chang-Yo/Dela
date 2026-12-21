import { createRoot } from 'react-dom/client';
import { FileText } from 'lucide-react';
import { Button } from '@dela-agent/ui/button';
import {
  createDocumentDrafts,
  EditorProvider,
  TextDocument,
  Toaster,
  Lightbox,
} from '@dela-agent/editor';
import '@dela-agent/editor/style.css';
import { Workbench, createWorkbenchLayout, type TabId } from '../src/browser';

const examples = new Map([
  ['notes.md', '# 课堂笔记\n\n在这里整理本周的学习内容。'],
  ['reading.txt', '阅读清单\n\n'],
]);
const stored = (id: string) => localStorage.getItem('workbench.demo.' + id) ?? examples.get(id);
const drafts = createDocumentDrafts({
  async read(id) {
    const text = stored(id);
    if (text === undefined) throw new Error('文档不存在');
    return {
      title: id,
      text,
      revision: 'text:' + text,
      format: id.endsWith('.md') ? 'markdown' : 'text',
    };
  },
  async saveNote({ id, text, revision }) {
    if (revision !== 'text:' + stored(id)) throw new Error('其他窗口已修改这份文档');
    localStorage.setItem('workbench.demo.' + id, text);
    return 'text:' + text;
  },
});
const nameOf = (tab: TabId) => tab.slice('document:'.length);
function Document({ tabId, groupId }: { tabId: TabId; groupId: string }) {
  return <TextDocument entryId={nameOf(tabId)} groupId={groupId} />;
}
const { useWorkbenchLayout: layout } = createWorkbenchLayout({
  closed(tab) {
    void drafts
      .getState()
      .close(nameOf(tab))
      .then((saved) => {
        if (!saved) layout.getState().openTab(tab);
      });
  },
});
const open = (id: string) => layout.getState().openTab(`document:${id}`);
function Desk() {
  return (
    <EditorProvider value={{ drafts }}>
      <main className="flex h-dvh min-w-0 flex-col bg-surface text-ink">
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
          <span className="mr-2 text-sm font-medium">Dela</span>
          {Array.from(examples.keys(), (id) => (
            <Button size="sm" variant="ghost" key={id} onClick={() => open(id)}>
              <FileText />
              {id}
            </Button>
          ))}
        </header>
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <Workbench
            layout={layout}
            titleOf={nameOf}
            renderTab={(props) => <Document {...props} />}
            empty={(group) => (
              <div className="grid flex-1 place-items-center">
                <Button onClick={() => layout.getState().openTab('document:notes.md', group.id)}>
                  打开课堂笔记
                </Button>
              </div>
            )}
          />
        </div>
        <Toaster />
        <Lightbox />
      </main>
    </EditorProvider>
  );
}
void layout
  .getState()
  .init(null)
  .then(() => {
    open('notes.md');
    createRoot(document.getElementById('root')!).render(<Desk />);
  });
