import { useQueryClient } from '@tanstack/react-query';
import { CredentialRow, DisconnectButton } from '../../../modules/settings/view';
import { Button } from '../../../ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../../ui/dialog';
import { BindForm } from './BindCard';
import { ShuiyuanIcon } from './shuiyuan-icon';
import { shuiyuanClient, useShuiyuanState } from './use-shuiyuan';

export function ShuiyuanCredential() {
  const queryClient = useQueryClient();
  const username = useShuiyuanState().data?.username;
  return (
    <CredentialRow
      connected={Boolean(username)}
      icon={ShuiyuanIcon}
      name="水源社区"
      settingId="shuiyuan"
      status={username ? `已授权 · @${username}` : '未授权'}
    >
      {username ? (
        <DisconnectButton
          label="解除授权"
          title="解除水源社区授权？"
          description={`Dela 将在水源社区撤销 @${username} 的访问密钥。下次使用需要重新授权。`}
          onDisconnect={async () => {
            await shuiyuanClient.unbind();
            await queryClient.resetQueries({ queryKey: ['shuiyuan'] });
          }}
        />
      ) : (
        <Dialog>
          <DialogTrigger asChild>
            <Button size="sm" variant="secondary">
              连接水源社区
            </Button>
          </DialogTrigger>
          <DialogContent scroll>
            <DialogHeader>
              <DialogTitle>连接水源社区</DialogTitle>
              <DialogClose />
            </DialogHeader>
            <DialogDescription>
              授权后，Dela 可以读取水源社区内容、回复帖子和发送私信。
            </DialogDescription>
            <div className="mt-4 grid gap-3">
              <BindForm />
            </div>
          </DialogContent>
        </Dialog>
      )}
    </CredentialRow>
  );
}
