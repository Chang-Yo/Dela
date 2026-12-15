import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createClient, errorMessage } from '../../../core/protocol/contract';
import {
  mailContract,
  type MailConfigureInput,
  type MailResult,
  type MailState,
} from '../contract';

export const mailClient = createClient(mailContract, window.dela?.bridge);

export const mailStateKey = ['mail', 'state'];
/** 邮箱页的读取都在这一前缀下，退出登录时一并清掉。 */
export const mailBoxKey = ['mail', 'box'];
export const draftsKey = [...mailBoxKey, 'drafts'];

export function useMailState(): MailState | undefined {
  return useQuery({
    queryKey: mailStateKey,
    queryFn: () => mailClient.state(),
    enabled: Boolean(window.dela),
  }).data;
}

export function useMailConnection() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = async (request: Promise<MailResult>) => {
    const result = await request;
    if (!result.ok) throw new Error(result.error);
    queryClient.setQueryData(mailStateKey, await mailClient.state());
  };

  const connect = async (input: MailConfigureInput) => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await refresh(mailClient.configure(input));
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const updatePassword = (password: string) => refresh(mailClient.updatePassword(password));

  const disconnect = async () => {
    await refresh(mailClient.disconnect());
    queryClient.removeQueries({ queryKey: mailBoxKey });
  };

  return { busy, error, connect, updatePassword, disconnect, clearError: () => setError(null) };
}
