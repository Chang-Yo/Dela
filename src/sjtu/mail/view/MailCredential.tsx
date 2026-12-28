import { useState } from 'react';
import { Mail } from 'lucide-react';
import { CredentialDialog, CredentialRow, DisconnectButton } from '../../../modules/settings/view';
import { Button } from '../../../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../../ui/dialog';
import { MailAccountForm } from './MailAccountForm';
import { saveComposers } from './compose-close';
import { mailClient, useMailConnection, useMailState } from './use-mail';

export function MailCredential() {
  const address = useMailState()?.account?.address;
  const [editing, setEditing] = useState(false);
  const { busy, error, connect, updatePassword, disconnect, clearError } = useMailConnection();

  const close = () => {
    setEditing(false);
    clearError();
  };

  return (
    <CredentialRow
      connected={Boolean(address)}
      icon={Mail}
      name="邮箱"
      settingId="mail"
      status={address ? `已连接 · ${address}` : '未连接'}
    >
      <Button onClick={() => setEditing(true)} size="sm" variant="secondary">
        {address ? '更新密码' : '连接邮箱'}
      </Button>
      {address && (
        <DisconnectButton
          label="退出登录"
          title="退出邮箱登录？"
          description={`将移除 ${address} 的登录凭据和本机邮件缓存，包括本地已删除邮件。服务器上的邮件和本地草稿会保留。`}
          onDisconnect={async () => {
            if (!(await saveComposers())) throw new Error('邮件尚未保存，请先回到邮箱处理草稿');
            await disconnect();
          }}
        />
      )}
      {editing && address && (
        <CredentialDialog
          title="更新邮箱密码"
          label="邮箱密码或授权码"
          description={`输入 ${address} 当前使用的密码。验证成功后只更新 Dela 保存的密码。`}
          onSave={async (password) => {
            await updatePassword(password);
            void mailClient.sync().catch(() => {});
          }}
          onClose={close}
        />
      )}
      <Dialog
        open={editing && !address}
        onOpenChange={(open) => {
          if (!open && !busy) close();
        }}
      >
        <DialogContent scroll>
          <DialogTitle>连接邮箱</DialogTitle>
          <DialogDescription className="mb-4">
            验证成功后，邮箱凭据将加密保存在本机。
          </DialogDescription>
          <MailAccountForm
            error={error}
            onSubmit={async (input) => {
              if (!(await connect(input))) return;
              close();
              void mailClient.sync().catch(() => {});
            }}
            submit={
              <div className="flex justify-end gap-2">
                <Button disabled={busy} onClick={close} variant="ghost">
                  取消
                </Button>
                <Button disabled={busy} type="submit">
                  {busy ? '正在验证…' : '连接并同步'}
                </Button>
              </div>
            }
          />
        </DialogContent>
      </Dialog>
    </CredentialRow>
  );
}
