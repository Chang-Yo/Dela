import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { errorMessage } from '@dela-agent/platform/contract';
import { Button } from '@dela-agent/ui/button';
import { DesktopOnlyNotice } from '@dela-agent/ui/desktop-only-notice';
import { ErrorText } from '@dela-agent/ui/error-text';
import { Input } from '@dela-agent/ui/input';
import { StepButton, type StepButtonState } from './step-controls';
import { StepGuide } from './step-guide';

type TokenStepProps = {
  title: string;
  label: string;
  description: string;
  tokenName: string;
  url: string;
  instructions: string;
  save: (token: string) => Promise<unknown>;
  onDone: () => void;
};

export function TokenStep({
  title,
  label,
  description,
  tokenName,
  url,
  instructions,
  save,
  onDone,
}: TokenStepProps) {
  const [token, setToken] = useState('');
  const [state, setState] = useState<StepButtonState>('idle');
  const [error, setError] = useState<string | null>(null);

  if (!window.dela) {
    return (
      <DesktopOnlyNotice
        description={`${label} 只加密保存在桌面端。`}
        title="请在 Dela 桌面端配置"
      />
    );
  }

  const submit = async () => {
    if (state === 'success') return onDone();
    if (state === 'busy') return;
    setState('busy');
    setError(null);
    try {
      await save(token.trim());
      setToken('');
      setState('success');
    } catch (cause) {
      setError(errorMessage(cause));
      setState('idle');
    }
  };

  return (
    <div className="grid gap-7">
      <header className="grid gap-2">
        <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
        <p className="text-sm leading-relaxed text-ink-3">{description}</p>
      </header>
      <StepGuide
        steps={[
          {
            title: `打开 ${tokenName} 页面`,
            content: (
              <Button
                className="justify-self-start"
                onClick={() => window.open(url)}
                type="button"
                variant="outline"
              >
                <ExternalLink aria-hidden="true" />
                打开 {new URL(url).hostname}
              </Button>
            ),
          },
          {
            title: `登录后创建 ${tokenName}`,
            content: <p className="text-sm leading-relaxed text-ink-3">{instructions}</p>,
          },
          {
            title: '粘贴到这里',
            content: (
              <form
                className="grid gap-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit();
                }}
              >
                <Input
                  size="lg"
                  aria-label={label}
                  autoComplete="off"
                  disabled={state === 'busy'}
                  onChange={(event) => {
                    setToken(event.target.value);
                    setError(null);
                    setState('idle');
                  }}
                  placeholder={state === 'success' ? '已保存，粘贴新凭据可替换' : label}
                  required={state !== 'success'}
                  type="password"
                  value={token}
                />
                {error && <ErrorText size="sm">{error}</ErrorText>}
                <StepButton
                  busyLabel="正在验证…"
                  disabled={state === 'idle' && !token.trim()}
                  idleLabel="保存并开启"
                  state={state}
                  successLabel="已开启，下一步"
                />
              </form>
            ),
          },
        ]}
      />
    </div>
  );
}
