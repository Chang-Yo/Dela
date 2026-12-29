import { useQuery } from '@tanstack/react-query';
import { createClient, errorMessage } from '../../../core/protocol/contract';
import { showToast } from '../../../ui/toast';
import { todoContract } from '../contract';

export const todoClient = createClient(todoContract, window.dela?.bridge);

/** 待办状态的唯一副本：主进程推送 todo:state 时直接写入这一键。 */
export function useTodoState() {
  return useQuery({ queryKey: ['todo', 'state'], queryFn: () => todoClient.state() });
}

export function markTodoRead(id: string) {
  void todoClient
    .markRead(id)
    .catch((reason: unknown) =>
      showToast({ variant: 'error', title: '标记已读失败', description: errorMessage(reason) }),
    );
}
