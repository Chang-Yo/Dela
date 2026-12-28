import { DelaBrand } from '../../settings/view';
import { Button } from '../../../ui/button';
import { useUpdateState, runUpdateAction } from './update';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../../../ui/dialog';

export function UpdatePrompt() {
  const { snapshot, preparingInstall, dismissedVersion } = useUpdateState();
  const installing = snapshot?.phase === 'installing';
  const busy = preparingInstall || installing;
  const version = snapshot?.version ?? snapshot?.currentVersion;
  const canPrompt = snapshot?.phase === 'available' || snapshot?.phase === 'ready';
  if (!busy && (!canPrompt || dismissedVersion === version)) return null;

  const dismiss = () => useUpdateState.setState({ dismissedVersion: version ?? null });
  const remindLater = async () => {
    if (await runUpdateAction('deferInstall')) dismiss();
  };

  return (
    <Dialog onOpenChange={(open) => !busy && !open && dismiss()} open>
      <DialogContent
        size={busy ? 'lg' : 'sm'}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        {busy ? (
          <>
            <div className="flex items-center gap-4">
              <DelaBrand alt="" className="size-20 shrink-0 sm:size-24" />
              <div>
                <DialogTitle className="text-xl sm:text-3xl">正在更新 Dela</DialogTitle>
                <DialogDescription className="text-sm text-ink-2">
                  {installing ? '正在安装更新，完成后将自动重启…' : '正在保存工作区…'}
                </DialogDescription>
              </div>
            </div>
            <div
              role="progressbar"
              aria-label="正在更新 Dela"
              className="mt-5 h-2 animate-shimmer rounded-full bg-center motion-reduce:animate-none"
              style={{
                backgroundImage:
                  'linear-gradient(90deg, var(--line) 35%, var(--success) 35% 65%, var(--line) 65%)',
                backgroundSize: '200% 100%',
              }}
            />
          </>
        ) : snapshot?.phase === 'available' ? (
          <>
            <DialogTitle>检测到新版本发布，是否下载更新？</DialogTitle>
            <DialogDescription>
              当前版本 {snapshot.currentVersion}，新版本 {version}
            </DialogDescription>
            <DialogFooter>
              <Button autoFocus onClick={dismiss} variant="ghost">
                稍后更新
              </Button>
              <Button onClick={() => void runUpdateAction('download')}>下载更新</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogTitle>新版本 {version}</DialogTitle>
            <DialogDescription>
              新版本已准备就绪，重启后完成安装。运行中的终端任务将被中止。
            </DialogDescription>
            <DialogFooter>
              <Button autoFocus onClick={() => void remindLater()} variant="secondary">
                下次启动时提醒
              </Button>
              <Button onClick={() => void runUpdateAction('install')}>重启并更新</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
