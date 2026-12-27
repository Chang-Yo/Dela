import { FileText, Globe, MessageSquare, Plug, Sparkles } from 'lucide-react';
import { fileIconUrl } from '../../workspace/view';

const icons = { file: FileText, session: MessageSquare, web: Globe, skill: Sparkles, mcp: Plug };

export function ReferenceIcon({
  title,
  kind,
  className,
}: {
  title: string;
  kind: keyof typeof icons;
  className: string;
}) {
  const url = kind === 'file' ? fileIconUrl(title) : null;
  const Icon = icons[kind];
  return url ? (
    <img alt="" draggable={false} src={url} className={className} />
  ) : (
    <Icon aria-hidden className={className} />
  );
}
