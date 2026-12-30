import type { ReactNode } from 'react';

/** 引导页提供拖拽区和居中的进度，右侧窗口操作由应用外壳统一渲染。 */
export function OnboardingWindowBar({ children }: { children?: ReactNode }) {
  return (
    <div className="relative z-10 grid h-12 shrink-0 place-items-center [-webkit-app-region:drag]">
      {children && <div className="pointer-events-none">{children}</div>}
    </div>
  );
}
