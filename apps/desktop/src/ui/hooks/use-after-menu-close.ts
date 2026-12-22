import { useRef } from 'react';

// 菜单关闭、归还焦点后再执行命令，避免抢走名称输入框的焦点。
export function useAfterMenuClose() {
  const pending = useRef<(() => void) | null>(null);
  return {
    defer: (action: () => void) => {
      pending.current = action;
    },
    onCloseAutoFocus: (event: Event) => {
      const action = pending.current;
      if (!action) return;
      pending.current = null;
      event.preventDefault();
      action();
    },
  };
}
