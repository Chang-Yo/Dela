import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays } from 'lucide-react';
import type { Navigate } from '../../../app/module';
import { Button } from '../../../ui/button';
import { CredentialRow } from '../../../modules/settings/view';
import { createClient, errorMessage } from '../../../core/protocol/contract';
import { showToast } from '../../../ui/toast';
import { shsmuTimetableContract } from '../contract';

const client = createClient(shsmuTimetableContract, window.dela?.bridge);

export function ShsmuTimetableCredential({ navigate }: { navigate: Navigate }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ['shsmu-timetable', 'state'],
    queryFn: () => client.state(),
  });
  const syncedAt = query.data?.lastSyncedAt;

  const disconnect = async () => {
    setBusy(true);
    try {
      const result = await client.disconnect();
      if (!result.ok) {
        showToast({
          variant: 'error',
          title: '退出登录失败',
          description: result.error ?? '未知错误',
        });
        return;
      }
      showToast({ variant: 'neutral', title: '已退出交医登录' });
      await queryClient.invalidateQueries({ queryKey: ['shsmu-timetable'] });
    } catch (error) {
      showToast({ variant: 'error', title: '退出登录失败', description: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <CredentialRow
      connected={Boolean(syncedAt)}
      description="上海交通大学医学院教学信息系统"
      icon={CalendarDays}
      name="交医教学信息系统"
      settingId="shsmu-timetable"
      status={syncedAt ? '已同步' : '未同步'}
    >
      {syncedAt ? (
        <Button
          className="shrink-0"
          disabled={busy}
          onClick={() => void disconnect()}
          size="sm"
          variant="ghost"
        >
          退出登录
        </Button>
      ) : null}
      <Button
        className="shrink-0"
        onClick={() => navigate({ page: 'shsmu-timetable' })}
        size="sm"
        variant="secondary"
      >
        前往
      </Button>
    </CredentialRow>
  );
}
