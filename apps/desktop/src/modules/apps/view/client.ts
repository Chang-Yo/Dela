import { Blocks } from 'lucide-react';
import type { NoticeKind } from '../../../../../../host/module';
import { useQuery } from '@tanstack/react-query';
import { createClient } from '@dela-agent/platform/contract';
import { appsContract } from '../contract';
export const appsClient = createClient(appsContract, window.dela?.bridge);
export function useApps() {
  return useQuery({
    queryKey: ['apps', 'list'],
    queryFn: () => appsClient.list(),
    enabled: !!window.dela,
    staleTime: Infinity,
  });
}

export function useAppNotices(builtin: Record<string, NoticeKind>) {
  const { data } = useApps();
  const kinds = { ...builtin };
  for (const app of data ?? [])
    if (app.enabled && app.notices) kinds[app.notices] = { label: app.name, icon: Blocks };
  return kinds;
}
