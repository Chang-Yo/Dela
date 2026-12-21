import { lazy, Suspense } from 'react';
import type { FileFormat } from '@dela-agent/platform/protocol/files';
const PdfReader = lazy(() => import('./PdfReader').then((m) => ({ default: m.PdfReader })));
const OfficePreview = lazy(() =>
  import('./OfficePreview').then((m) => ({ default: m.OfficePreview })),
);

export function StandalonePreview({
  format,
  url,
  title,
  groupId,
}: {
  format: FileFormat;
  url: string;
  title: string;
  groupId: string;
}) {
  return (
    <Suspense fallback={<p className="p-4 text-sm text-ink-3">正在打开…</p>}>
      {format === 'pdf' ? (
        <PdfReader url={url} groupId={groupId} title={title} initialScroll={() => 0} />
      ) : format === 'docx' || format === 'pptx' || format === 'xlsx' ? (
        <OfficePreview url={url} kind={format} />
      ) : (
        <img alt={title} src={url} className="min-h-0 flex-1 object-contain" />
      )}
    </Suspense>
  );
}
