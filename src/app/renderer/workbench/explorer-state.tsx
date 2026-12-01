// 工作台目录侧栏的运行时可见性：窄屏媒体查询镜像；抽屉开合在 mobile-drawer，宽屏折叠是偏好，见 preferences。
import { create } from 'zustand';
import { PanelLeft, PanelLeftClose } from 'lucide-react';
import { usePreferences } from '../shell/preferences';
import { useMobileDrawer } from '../shell/mobile-drawer';
import { Button } from '../../../ui/button';

const NARROW_QUERY = '(max-width: 767px)';

type Store = {
  narrow: boolean;
};

export const useExplorerState = create<Store>(() => ({
  narrow: typeof window !== 'undefined' && window.matchMedia(NARROW_QUERY).matches,
}));

if (typeof window !== 'undefined') {
  const media = window.matchMedia(NARROW_QUERY);
  media.addEventListener('change', () => {
    const narrow = media.matches;
    useExplorerState.setState({ narrow });
    if (!narrow) useMobileDrawer.getState().setDrawer(null);
  });
}

export function ExplorerToggleButton({ className }: { className?: string }) {
  const narrow = useExplorerState((s) => s.narrow);
  const mobileOpen = useMobileDrawer((s) => s.drawer === 'explorer');
  const collapsed = usePreferences((s) => s.workspaceSidebarCollapsed);
  const hidden = narrow ? !mobileOpen : collapsed;
  if (narrow && mobileOpen) return null;
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={hidden ? '展开目录' : '收起目录'}
      className={className}
      onClick={() => {
        if (narrow) useMobileDrawer.getState().setDrawer(mobileOpen ? null : 'explorer');
        else usePreferences.getState().setPreference('workspaceSidebarCollapsed', !collapsed);
      }}
      title={hidden ? '展开目录' : '收起目录'}
    >
      {hidden ? <PanelLeft strokeWidth={1.8} /> : <PanelLeftClose strokeWidth={1.8} />}
    </Button>
  );
}
