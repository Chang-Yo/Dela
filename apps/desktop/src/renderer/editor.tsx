import './styles/globals.css';
import { createContext, useContext, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FilePlus2, FolderOpen } from 'lucide-react';
import { createClient, errorMessage } from '@dela-agent/platform/contract';
import {
  createDocumentDrafts,
  hasUnsavedText,
  EditorProvider,
  TextDocument,
  Lightbox,
  Toaster,
} from '@dela-agent/editor';
import { Workbench, createWorkbenchLayout, type TabId } from '@dela-agent/workbench';
import { Button } from '@kynthos/ui/Button';
import { showToast } from '@dela-internal/components/toaster';
import { StandalonePreview } from '../modules/document/view';
import { editorContract, type EditorFile } from '../bootstrap/editor-contract';

const client = createClient(editorContract, window.dela?.bridge);
const queries = new QueryClient();
const drafts = createDocumentDrafts({ read: client.read, saveNote: client.save });
const fileId = (tab: TabId) => tab.slice('document:'.length);
const { useWorkbenchLayout: layout } = createWorkbenchLayout({
  closed(tab) {
    void drafts
      .getState()
      .close(fileId(tab))
      .then((saved) => {
        if (!saved) layout.getState().openTab(tab);
      });
  },
});
const Files = createContext<ReadonlyMap<TabId, EditorFile>>(new Map());

function FileView({ tabId, groupId }: { tabId: TabId; groupId: string }) {
  const file = useContext(Files).get(tabId);
  if (!file) return null;
  if (file.format === 'text' || file.format === 'markdown')
    return <TextDocument entryId={file.id} groupId={groupId} />;
  return (
    <StandalonePreview
      title={file.title}
      format={file.format}
      groupId={groupId}
      url={'dela-resource://editor/' + file.id}
    />
  );
}
function EditorWindow() {
  const [files, setFiles] = useState(new Map<TabId, EditorFile>());
  const choose = async (action: 'create' | 'open', group?: string) => {
    try {
      const selected = await client.choose(action);
      const tabs = selected.map((file): [TabId, EditorFile] => [`document:${file.id}`, file]);
      setFiles((previous) => new Map([...previous, ...tabs]));
      for (const [tab] of tabs) layout.getState().openTab(tab, group);
    } catch (error) {
      showToast({ variant: 'error', title: '打开文件失败', description: errorMessage(error) });
    }
  };
  return (
    <EditorProvider value={{ drafts }}>
      <Files.Provider value={files}>
        <main
          className="flex h-dvh min-w-0 flex-col bg-surface text-ink"
          onKeyDown={(event) => {
            if (!(event.ctrlKey || event.metaKey) || event.altKey || event.nativeEvent.isComposing)
              return;
            if (event.key.toLowerCase() === 'o') {
              event.preventDefault();
              void choose('open');
            }
          }}
        >
          <header className="flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-2">
            <span className="mr-3 text-sm font-semibold">Dela</span>
            <Button variant="ghost" size="sm" onClick={() => void choose('create')}>
              <FilePlus2 />
              新建笔记
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void choose('open')}>
              <FolderOpen />
              打开文件
            </Button>
          </header>
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <Workbench
              layout={layout}
              titleOf={(tab) => files.get(tab)?.title ?? '文档'}
              renderTab={(props) => <FileView {...props} />}
              files={
                new Map(
                  Array.from(files, ([tab, file]) => [
                    tab,
                    { path: file.path, relativePath: null, revealId: null },
                  ]),
                )
              }
              empty={(group) => (
                <div className="m-auto flex flex-col items-center gap-3 p-4 text-center">
                  <Button variant="outline" onClick={() => void choose('open', group.id)}>
                    <FolderOpen />
                    打开学习资料
                  </Button>
                  <span className="text-xs text-ink-3">Markdown、文本、PDF、Office 和图片</span>
                </div>
              )}
            />
          </div>
        </main>
      </Files.Provider>
      <Lightbox />
      <Toaster />
    </EditorProvider>
  );
}
window.addEventListener('beforeunload', (event) => {
  if (Object.values(drafts.getState().drafts).some((d) => d.saving || hasUnsavedText(d))) {
    event.preventDefault();
    event.returnValue = true;
  }
});
void layout
  .getState()
  .init(null)
  .then(() => {
    createRoot(document.getElementById('root')!).render(
      <QueryClientProvider client={queries}>
        <EditorWindow />
      </QueryClientProvider>,
    );
  });
