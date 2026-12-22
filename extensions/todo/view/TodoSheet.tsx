import type { ReactNode } from 'react';
import { Sheet, SheetContent, SheetTitle } from '@kynthos/ui/Sheet';

export function TodoSheet({
  title,
  onClose,
  children,
  fixedHeight = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  fixedHeight?: boolean;
}) {
  return (
    <Sheet onOpenChange={(open) => !open && onClose()} open>
      <SheetContent
        aria-describedby={undefined}
        closeLabel="关闭"
        className={fixedHeight ? 'h-5/6' : undefined}
      >
        <SheetTitle className="break-words tracking-tight">{title}</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  );
}
