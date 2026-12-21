import { CircleArrowUp } from 'lucide-react';
import { useUpdateState, updateView } from './update';
import { Button } from '@dela-agent/ui/button';

export function UpdateBadge({ onOpen }: { onOpen: () => void }) {
  const pending = useUpdateState(({ snapshot }) => snapshot && updateView(snapshot).pending);
  if (!pending) return null;

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="[-webkit-app-region:no-drag] ml-2 text-success hover:text-success"
      aria-label="软件更新"
      onClick={onOpen}
      title="软件更新"
    >
      <CircleArrowUp strokeWidth={1.8} />
    </Button>
  );
}
