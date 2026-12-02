import { useQuery } from '@tanstack/react-query';
import { createClient } from '../../../core/protocol/contract';
import { noticeContract } from '../contract';

export const noticeClient = createClient(noticeContract, window.dela?.bridge);

export function useNoticeFeeds() {
  return useQuery({ queryKey: ['notice', 'feeds'], queryFn: () => noticeClient.list() });
}
