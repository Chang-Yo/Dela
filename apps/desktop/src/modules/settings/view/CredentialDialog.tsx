import { useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { errorMessage } from '@dela-agent/platform/contract';
import { Button } from '@kynthos/ui/Button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@kynthos/ui/Dialog';
import { Field } from '@kynthos/ui/Field';
import { Input } from '@kynthos/ui/Input';
import { showToast } from '@dela-internal/components/toaster';

export function CredentialDialog({
  title,
  label,
  description,
  url,
  onSave,
  onClose,
  children,
}: {
  title: string;
  label: string;
  description: string;
  url?: string;
  onSave: (value: string) => Promise<void>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent hasCloseButton={false} className="max-w-md max-h-9/10">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="wrap-anywhere">{description}</DialogDescription>
        <form
          className="mt-4 grid gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy || !value.trim()) return;
            setBusy(true);
            try {
              await onSave(value);
              onClose();
              showToast({ variant: 'success', title: `${label} 已保存` });
            } catch (cause) {
              setError(errorMessage(cause));
              setBusy(false);
            }
          }}
        >
          <Field label={label} error={error}>
            <Input
              autoComplete="off"
              autoFocus
              disabled={busy}
              onChange={(event) => {
                setValue(event.target.value);
                setError(null);
              }}
              required
              type="password"
              value={value}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            {url && (
              <Button onClick={() => window.open(url)} size="sm" variant="link">
                获取 {label}
                <ExternalLink />
              </Button>
            )}
            <fieldset
              disabled={busy}
              className="ml-auto flex flex-wrap items-center justify-end gap-2"
            >
              {children}
              <Button onClick={onClose} variant="ghost">
                取消
              </Button>
              <Button disabled={!value.trim()} type="submit">
                {busy ? '正在验证…' : '验证并保存'}
              </Button>
            </fieldset>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
