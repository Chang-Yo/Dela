import { useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { CredentialRow } from '../../../modules/settings/view';
import { Button } from '../../../ui/button';
import { CanvasConnectDialog, CanvasDisconnectButton } from './CanvasConnectDialog';
import { useCanvasState } from './use-canvas';

export function CanvasCredential() {
  const { connected } = useCanvasState();
  const [dialog, setDialog] = useState(false);
  return (
    <CredentialRow
      connected={connected}
      icon={GraduationCap}
      name="Canvas"
      settingId="canvas"
      status={connected ? '已保存 Access Token' : '未配置 Access Token'}
    >
      <Button onClick={() => setDialog(true)} size="sm" variant="secondary">
        {connected ? '更换 Token' : '填写 Token'}
      </Button>
      {connected && <CanvasDisconnectButton />}
      {dialog && <CanvasConnectDialog onClose={() => setDialog(false)} />}
    </CredentialRow>
  );
}
