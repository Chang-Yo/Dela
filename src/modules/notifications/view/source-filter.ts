import { create } from 'zustand';

interface SourceFilterState {
  selected: string;
  select: (source: string) => void;
}

export const useNotificationSourceFilter = create<SourceFilterState>()((set) => ({
  selected: 'all',
  select: (selected) => set({ selected }),
}));
