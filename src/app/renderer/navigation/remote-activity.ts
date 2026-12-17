// 目录树按项目记录远端根目录的加载状态，错误详情由目录查询直接显示。
import { create } from 'zustand';

export type RemotePhase = 'connecting' | 'ready' | 'failed';

export interface RemoteActivity {
  phase: RemotePhase;
}

type Store = {
  byProject: Record<string, RemoteActivity>;
  setPhase: (projectId: string, phase: RemotePhase) => void;
};

export const useRemoteActivity = create<Store>((set) => ({
  byProject: {},
  setPhase: (projectId, phase) =>
    set((state) => {
      if (state.byProject[projectId]?.phase === phase) return state;
      return { byProject: { ...state.byProject, [projectId]: { phase } } };
    }),
}));
