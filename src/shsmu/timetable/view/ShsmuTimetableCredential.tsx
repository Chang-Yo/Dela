import { useQuery } from '@tanstack/react-query';
import { CalendarDays } from 'lucide-react';
import type { Navigate } from '../../../app/module';
import { Button } from '../../../ui/button';
import { CredentialRow } from '../../../modules/settings/view';
import { createClient } from '../../../core/protocol/contract';
import { shsmuTimetableContract } from '../contract';

const client = createClient(shsmuTimetableContract, window.dela?.bridge);

export function ShsmuTimetableCredential({ navigate }: { navigate: Navigate }) {
  const query = useQuery({
    queryKey: ['shsmu-timetable', 'state'],
    queryFn: () => client.state(),
  });
  const syncedAt = query.data?.lastSyncedAt;
  return (
    <CredentialRow
      connected={Boolean(syncedAt)}
      description="上海交通大学医学院教学信息系统"
      icon={CalendarDays}
      name="交医教学信息系统"
      settingId="shsmu-timetable"
      status={syncedAt ? '已同步' : '未同步'}
    >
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
