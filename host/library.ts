import type { DocumentContent, WorkspaceEntry } from '@dela-agent/platform/protocol/workbench';
import type { ExplorerSectionProps } from '@dela-agent/workbench';
import type { QueryClient } from '@tanstack/react-query';
import type { ComponentType, ReactNode } from 'react';

type FileReference = { key: string; title: string };
type Candidate = { path: string; title: string };
export type AttachLibrary<Source> = (sources: readonly Source[]) => {
  nav: {
    id: 'sources';
    label: string;
    icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  };
  Panel: ComponentType<ExplorerSectionProps & { children: ReactNode; rootId: string }>;
  root(directory: string): string;
  entries(entries: WorkspaceEntry[], root: string): WorkspaceEntry[];
  references: { queryKey: readonly unknown[]; queryFn(): Promise<Candidate[]> }[];
  mergeReferences(files: FileReference[], extra: Candidate[]): FileReference[];
  of(id: string):
    | {
        read(id: string): Promise<DocumentContent>;
        exportToProject(id: string, parentId: string): Promise<WorkspaceEntry>;
      }
    | undefined;
  title(id: string, client: QueryClient): string | undefined;
  fromLink(url: string, client: QueryClient): string | undefined;
};
