import { create } from 'zustand';
import { relocateWorkspacePath } from '../../workspace/contract';

export const useMomentSelection = create<{
  selected: Record<string, string>;
  select: (projectId: string, id: string) => void;
  relocate: (from: string, to: string) => void;
}>((set) => ({
  selected: {},
  select: (projectId, id) => set((state) => ({ selected: { ...state.selected, [projectId]: id } })),
  relocate: (from, to) =>
    set((state) => ({
      selected: Object.fromEntries(
        Object.entries(state.selected).map(([key, path]) => [
          key,
          relocateWorkspacePath(path, from, to),
        ]),
      ),
    })),
}));
