import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { WorkspaceEntry } from '../../../modules/workspace/contract';
import { onWorkspaceEvent, workspaceClient } from '../../../modules/workspace/view';

const noLocalFiles: WorkspaceEntry[] = [];

const LOCAL_CHANGE_DEBOUNCE_MS = 300;

const normalized = (value: string) =>
  /^[a-z]:[\\/]/i.test(value) ? value.replaceAll('\\', '/').toLowerCase() : value;

const localReferencesKey = (cwd: string | null) => ['workspace', 'localReferenceFiles', cwd];

export function useLocalReferences(cwd: string | null): WorkspaceEntry[] {
  const queryClient = useQueryClient();
  const files = useQuery({
    queryKey: localReferencesKey(cwd),
    queryFn: cwd
      ? () =>
          workspaceClient.localReferenceFiles(cwd).catch((error: unknown) => {
            console.error('[workspace] 读取引用候选失败', error);
            throw error;
          })
      : skipToken,
  });

  useEffect(() => {
    if (!cwd) return;
    const root = normalized(cwd).replace(/\/$/, '');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = onWorkspaceEvent('changed', (paths) => {
      if (
        !paths.some((path) => normalized(path) === root || normalized(path).startsWith(`${root}/`))
      )
        return;
      clearTimeout(timer);
      timer = setTimeout(
        () =>
          void queryClient.invalidateQueries({ queryKey: localReferencesKey(cwd), exact: true }),
        LOCAL_CHANGE_DEBOUNCE_MS,
      );
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [cwd, queryClient]);

  return files.data ?? noLocalFiles;
}
