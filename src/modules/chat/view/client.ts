import { agentContract } from '@dela-agent/platform/protocol/agent';
import { capabilitiesContract } from '@dela-agent/platform/protocol/capabilities';
import { createClient, subscribe, type EventPayload } from '@dela-agent/platform/contract';
import { llmContract } from '@dela-agent/platform/protocol/llm';
import { chatContract } from '../contract';

// 会话 store 在模块加载时订阅事件，node 环境的测试也会加载到这里。
const bridge = typeof window === 'undefined' ? undefined : window.dela?.bridge;

export const agentClient = createClient(agentContract, bridge);
export const chatClient = createClient(chatContract, bridge);
export const llmClient = createClient(llmContract, bridge);
export const capabilitiesClient = createClient(capabilitiesContract, bridge);

export function onAgentEvent<K extends keyof (typeof agentContract)['events'] & string>(
  name: K,
  listener: (payload: EventPayload<typeof agentContract, K>) => void,
): () => void {
  return subscribe(agentContract, bridge, name, listener);
}

export function onWebSearchChanged(listener: () => void): () => void {
  return subscribe(capabilitiesContract, bridge, 'webSearchChanged', listener);
}
