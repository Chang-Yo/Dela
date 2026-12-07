import { isAbsolute, relative, sep } from 'node:path';
import { createStore } from 'zustand/vanilla';
import { llmModelSettings } from '../../../core/protocol/llm-models';
import { usableLlmProviders } from '../../../core/agent/providers';
import { completeText } from '../../../core/agent/pi';
import { latestSessionModel } from '../../../core/agent/session/store';
import { emit, hostPorts } from '../../../core/ports';
import type { Handlers } from '../../../core/protocol/contract';
import { entry } from '../../workspace';
import { parseRemoteNodeId } from '../../workspace/contract';
import { chatContract } from '../contract';

const requests = createStore(() => ({ active: new Map<string, AbortController>() }));

function projectOf(entryId: string | undefined): string | null {
  if (!entryId) return null;
  const remote = parseRemoteNodeId(entryId);
  if (remote) return remote.projectId;
  try {
    const path = entry(entryId).path;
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

const SYSTEM_PROMPT =
  '你是文献解释助手。用户选中了一段文字，请解释它的含义：讲清概念、作用与它在上下文里的角色。区分原文、推断与常识；你只有选区及有限上下文，不得声称读过全文。默认中文回答，简洁准确。';

export const selectionHandlers: Pick<
  Handlers<typeof chatContract>,
  'explainSelection' | 'cancelExplanation'
> = {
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
      emit(chatContract, 'selectionExplanation', { requestId: input.requestId, text });
    };
    try {
      const choice = explainModel(projectOf(input.entryId));
      const answer = await completeText(choice, {
        systemPrompt: SYSTEM_PROMPT,
        prompt: [
          `来源：${input.title}`,
          `上文：${input.context.before || '（无）'}`,
          `选中的文字：${input.context.quote}`,
          `下文：${input.context.after || '（无）'}`,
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
