// 工作台目录侧栏的运行时可见性：窄屏媒体查询镜像；抽屉开合在 mobile-drawer，宽屏折叠是偏好，见 preferences。
import { create } from 'zustand';
import { ListTree } from 'lucide-react';
import { usePreferences } from '../shell/preferences';
import { useMobileDrawer } from '../shell/mobile-drawer';
import { Button } from '../../../ui/button';

const NARROW_QUERY = '(max-width: 767px)';

type Store = {
  narrow: boolean;
  compactSplit: boolean;
};

export const useExplorerState = create<Store>(() => ({
  narrow: typeof window !== 'undefined' && window.matchMedia(NARROW_QUERY).matches,
  compactSplit: false,
}));

if (typeof window !== 'undefined') {
  const media = window.matchMedia(NARROW_QUERY);
  media.addEventListener('change', () => {
    const narrow = media.matches;
    useExplorerState.setState({ narrow });
    if (!narrow) useMobileDrawer.getState().setDrawer(null);
  });
}

export const useExplorerDrawer = () => useExplorerState((s) => s.narrow || s.compactSplit);

/** 目录是否收起：收起时切换按钮浮在工作区左上角，标签栏要让出位置。 */
export function useExplorerHidden() {
  const narrow = useExplorerDrawer();
  const mobileOpen = useMobileDrawer((s) => s.drawer === 'explorer');
  const collapsed = usePreferences((s) => s.workspaceSidebarCollapsed);
  return narrow ? !mobileOpen : collapsed;
}

export function ExplorerToggleButton({ className }: { className?: string }) {
  const narrow = useExplorerDrawer();
  const mobileOpen = useMobileDrawer((s) => s.drawer === 'explorer');
  const collapsed = usePreferences((s) => s.workspaceSidebarCollapsed);
  const hidden = useExplorerHidden();
  if (narrow && mobileOpen) return null;
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={hidden ? '展开目录' : '收起目录'}
      className={className}
      onClick={() => {
        if (narrow) useMobileDrawer.getState().setDrawer(mobileOpen ? null : 'explorer');
        else usePreferences.getState().setPreference('workspaceSidebarCollapsed', !collapsed);
      }}
      title={hidden ? '展开目录' : '收起目录'}
    >
      <ListTree strokeWidth={1.8} />
    </Button>
  );
}
