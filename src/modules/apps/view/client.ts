import { useQuery } from '@tanstack/react-query';
import { createClient } from '@dela/platform/contract';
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
