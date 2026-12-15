import { useQueryClient } from '@tanstack/react-query';
import { CredentialDialog, DisconnectButton } from '../../../modules/settings/view';
import { canvasClient, stateKey, useCanvasState } from './use-canvas';

export function CanvasDisconnectButton({ onClose }: { onClose?: () => void }) {
  const queryClient = useQueryClient();
  return (
    <DisconnectButton
      title="断开 Canvas 连接？"
      description="移除本机的 Access Token，停止同步课程和作业。已下载的课件会保留。要撤销令牌，请前往 Canvas 设置。"
      onDisconnect={async () => {
        queryClient.setQueryData(stateKey, await canvasClient.disconnect());
        onClose?.();
      }}
    />
  );
}

export function CanvasConnectDialog({
  onClose,
  showDisconnect,
}: {
  onClose: () => void;
  showDisconnect?: boolean;
}) {
  const queryClient = useQueryClient();
  const { connected } = useCanvasState();
  return (
    <CredentialDialog
      title={connected ? '更换 Canvas Access Token' : '连接 Canvas'}
      label="Access Token"
      description={
        connected
          ? '验证新令牌并读取课程列表后，再替换本机保存的令牌。'
          : '在 Canvas 个人设置中创建访问许可证，复制令牌后粘贴到这里。'
      }
      url="https://oc.sjtu.edu.cn/profile/settings"
      onSave={async (token) => {
        queryClient.setQueryData(stateKey, await canvasClient.connect(token));
      }}
      onClose={onClose}
    >
      {showDisconnect && connected && <CanvasDisconnectButton onClose={onClose} />}
    </CredentialDialog>
  );
}
