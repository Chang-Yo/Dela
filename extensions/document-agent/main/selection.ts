import { isAbsolute, relative, sep } from 'node:path';
import { createStore } from 'zustand/vanilla';
import { llmModelSettings } from '@dela-agent/platform/protocol/llm-models';
import { usableLlmProviders } from '@dela-agent/harness/providers';
import { completeText } from '@dela-agent/harness/pi';
import { latestSessionModel } from '@dela-agent/harness/sessions';
import { emit, hostPorts } from '@dela-agent/platform/ports';
import type { Handlers } from '@dela-agent/platform/contract';
import type { InnerHost } from '../../../host/module';
import { selectionContract } from '../contract';
import selectionPrompt from './selection-prompt.md?raw';

function projectOf(
  lookupEntry: InnerHost['lookupEntry'],
  entryId: string | undefined,
): string | null {
  if (!entryId) return null;
  try {
    const item = lookupEntry(entryId);
    if ('projectId' in item) return item.projectId;
    const path = item.path;
    if (!path) return null;
    return (
      hostPorts()
        .projects.local()
        .filter((project) => {
          const suffix = relative(project.path, path);
          return !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith(`..${sep}`);
        })
        .sort((a, b) => b.path.length - a.path.length)[0]?.id ?? null
    );
  } catch {
    return null;
  }
}

function explainModel(projectId: string | null) {
  const providers = usableLlmProviders();
  for (const scope of projectId ? [projectId, null] : [null]) {
    const recent = latestSessionModel(scope);
    if (!recent?.model) continue;
    const provider = providers.find((item) => item.id === recent.provider_id);
    if (!provider?.models.includes(recent.model)) continue;
    const settings = llmModelSettings(provider, recent.model);
    const effort =
      recent.effort && settings.effortLevels.includes(recent.effort)
        ? recent.effort
        : (settings.effort ?? null);
    return { provider, model: recent.model, effort };
  }
  const provider = providers.find((item) => item.models.length > 0);
  if (!provider) throw new Error('模型服务不可用，请在设置中启用并配置 API Key');
  return {
    provider,
    model: provider.models[0]!,
    effort: llmModelSettings(provider, provider.models[0]!).effort ?? null,
  };
}

export function createSelectionHandlers(
  lookupEntry: InnerHost['lookupEntry'],
): Handlers<typeof selectionContract> {
  const requests = createStore(() => ({ active: new Map<string, AbortController>() }));
  return {
    async explainSelection(input) {
      const controller = new AbortController();
      requests.setState(({ active }) => ({
        active: new Map(active).set(input.requestId, controller),
      }));
      let partial = '';
      let published = 0;
      const publish = (text: string, force = false) => {
        const now = Date.now();
        if (!force && now - published < 100) return;
        published = now;
        emit(selectionContract, 'selectionExplanation', { requestId: input.requestId, text });
      };
      try {
        const choice = explainModel(projectOf(lookupEntry, input.entryId));
        const answer = await completeText(choice, {
          systemPrompt: selectionPrompt.trim(),
          prompt: [
            `Source: ${input.title}`,
            `Before: ${input.context.before || '(none)'}`,
            `Selection: ${input.context.quote}`,
            `After: ${input.context.after || '(none)'}`,
          ].join('\n\n'),
          signal: controller.signal,
          onText(text) {
            partial = text;
            publish(text);
          },
        });
        publish(answer, true);
        return { text: answer, stopped: false };
      } catch (error) {
        publish(partial, true);
        if (controller.signal.aborted) {
          return { text: partial, stopped: true };
        }
        throw error;
      } finally {
        requests.setState(({ active }) => {
          const next = new Map(active);
          if (next.get(input.requestId) === controller) next.delete(input.requestId);
          return { active: next };
        });
      }
    },
    cancelExplanation(id) {
      requests.getState().active.get(id)?.abort();
    },
  };
}
