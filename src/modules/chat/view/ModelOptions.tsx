import { useState } from 'react';
import type { LlmProviderView } from '@dela-agent/platform/protocol/llm';
import {
  PromptInputOptionList,
  PromptInputOption,
  PromptInputOptionCheck,
} from '../../../ui/agent/prompt-input';

export function ModelOptions({
  providers,
  providerId,
  model,
  onModelSelect,
}: {
  providers: Pick<LlmProviderView, 'id' | 'name' | 'models'>[];
  providerId: string | null;
  model: string;
  onModelSelect: (provider: Pick<LlmProviderView, 'id' | 'name' | 'models'>, model: string) => void;
}) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const focused =
    providers.find((provider) => provider.id === focusedId) ??
    providers.find((provider) => provider.id === providerId) ??
    providers[0] ??
    null;
  return (
    <div className="flex gap-0.5">
      <PromptInputOptionList
        aria-label="模型服务"
        className="max-h-64 w-28 shrink-0 overflow-y-auto"
      >
        {providers.map((provider) => (
          <PromptInputOption
            active={provider.id === focused?.id}
            key={provider.id}
            onClick={() => setFocusedId(provider.id)}
          >
            <span className="truncate">{provider.name}</span>
            {provider.id === providerId && (
              <span
                aria-label="当前已选"
                className="ms-auto size-1.5 shrink-0 rounded-full bg-success"
                title="当前已选"
              />
            )}
          </PromptInputOption>
        ))}
      </PromptInputOptionList>
      <PromptInputOptionList
        aria-label="模型"
        className="max-h-64 min-w-0 flex-1 overflow-y-auto border-l border-line pl-1.5"
      >
        {focused?.models.map((item) => (
          <PromptInputOption
            active={focused.id === providerId && model === item}
            key={item}
            onClick={() => {
              onModelSelect(focused, item);
            }}
          >
            <span className="truncate">{item}</span>
            {focused.id === providerId && model === item && <PromptInputOptionCheck />}
          </PromptInputOption>
        ))}
      </PromptInputOptionList>
    </div>
  );
}
