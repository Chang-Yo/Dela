import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '../button';
import { Tooltip } from '../tooltip';

const COPY_FEEDBACK_MS = 1500;

function CopyAction({
  text,
  label,
  size = 'icon-sm',
  className,
}: {
  text: string;
  label: string;
  size?: 'icon-xs' | 'icon-sm';
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const currentLabel = copied ? '已复制' : label;
  return (
    <Tooltip content={currentLabel}>
      <Button
        variant="ghost"
        size={size}
        className={className}
        aria-label={currentLabel}
        data-slot="copy-action"
        onClick={() => {
          void navigator.clipboard.writeText(text);
          setCopied(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
        }}
      >
        {copied ? <Check className="text-success" /> : <Copy />}
      </Button>
    </Tooltip>
  );
}

export { CopyAction };
