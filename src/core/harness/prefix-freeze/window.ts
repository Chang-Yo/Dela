import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { AvailabilityDeviation, HarnessModelContext } from '../contracts';
import {
  type CatalogSignature,
  diffSignatures,
  formatSkillAvailabilityNotice,
  formatToolAvailabilityNotice,
  shouldEmitDeviationNotice,
} from './notices';

export interface PrefixWindowSnapshot {
  fingerprint: string;
  inlineTools: readonly (CatalogSignature & {
    name: string;
    description: string;
    parameters: unknown;
  })[];
  deferredTools: ReadonlyMap<string, CatalogSignature>;
  deferredCatalogMessage: string;
  skillCatalog: string;
  skillSignatures: ReadonlyMap<string, { signature: string }>;
  agentsFiles: readonly { path: string; content: string }[];
}

export interface PrefixWindowInput {
  fingerprint: Pick<HarnessModelContext, 'provider' | 'modelId' | 'contextWindow'> & {
    ptcActive: boolean;
    upstreamPromptHash?: string;
  };
  inlineTools: readonly (ToolDefinition & CatalogSignature)[];
  deferredTools: ReadonlyMap<string, CatalogSignature & { execute?: ToolDefinition['execute'] }>;
  deferredCatalogMessage: string;
  skillCatalog: string;
  skillSignatures: ReadonlyMap<string, string | { signature: string }>;
  agentsFiles: PrefixWindowSnapshot['agentsFiles'];
}

function buildSnapshotFromLive(
  live: PrefixWindowInput,
  fingerprint: string,
  inline: PrefixWindowInput['inlineTools'],
  skillSignatures: PrefixWindowSnapshot['skillSignatures'],
) {
  return {
    fingerprint,
    inlineTools: inline.map(({ execute: _execute, ...tool }) => ({
      ...tool,
      parameters: structuredClone(tool.parameters),
    })),
    deferredTools: new Map(
      [...live.deferredTools].map(([name, { signature, serverName }]) => [
        name,
        { signature, serverName },
      ]),
    ),
    deferredCatalogMessage: live.deferredCatalogMessage,
    skillCatalog: live.skillCatalog,
    skillSignatures,
    agentsFiles: live.agentsFiles.map((file) => ({ ...file })),
  } satisfies PrefixWindowSnapshot;
}

interface StagedTurn {
  id: number;
  snapshot?: ReturnType<typeof buildSnapshotFromLive>;
  pendingToldTools?: ReadonlyMap<string, AvailabilityDeviation>;
  pendingToldSkills?: ReadonlyMap<string, AvailabilityDeviation>;
}

export class PrefixWindowManager {
  private counter = 0;
  private frozen?: ReturnType<typeof buildSnapshotFromLive>;
  private staged?: StagedTurn;
  private toldTools?: ReadonlyMap<string, AvailabilityDeviation>;
  private toldSkills?: ReadonlyMap<string, AvailabilityDeviation>;
  private everToldTools = false;
  private everToldSkills = false;

  planTurn(live: PrefixWindowInput) {
    const { provider, modelId, contextWindow, ptcActive, upstreamPromptHash } = live.fingerprint;
    const fingerprint = JSON.stringify([
      provider,
      modelId,
      contextWindow,
      ptcActive,
      upstreamPromptHash,
    ]);
    const inline = live.inlineTools.filter((tool) => tool.exposure !== 'hidden');
    const liveTools = new Map(live.deferredTools);
    for (const tool of inline) liveTools.set(tool.name, tool);
    const liveSkills = new Map<string, { signature: string }>();
    for (const [key, entry] of live.skillSignatures) {
      liveSkills.set(key, { signature: typeof entry === 'string' ? entry : entry.signature });
    }

    const frozen = this.frozen;
    const needsGateway =
      frozen &&
      live.deferredTools.size > 0 &&
      ['tool_search', ptcActive ? 'run_code' : 'mcp_invoke'].some(
        (name) =>
          inline.some((tool) => tool.name === name) &&
          !frozen.inlineTools.some((tool) => tool.name === name),
      );
    if (frozen && (fingerprint !== frozen.fingerprint || needsGateway)) {
      this.resetWindow('reload');
    }

    const staged: StagedTurn = { id: ++this.counter };
    const trailingNotices: string[] = [];
    let snapshot = this.frozen;
    if (!snapshot) {
      snapshot = buildSnapshotFromLive(live, fingerprint, inline, liveSkills);
      staged.snapshot = snapshot;
    } else {
      const frozenTools = new Map<string, CatalogSignature>(snapshot.deferredTools);
      for (const tool of snapshot.inlineTools) frozenTools.set(tool.name, tool);
      const toolChanges = diffSignatures(frozenTools, liveTools);
      if (shouldEmitDeviationNotice(this.toldTools, this.everToldTools, toolChanges)) {
        trailingNotices.push(formatToolAvailabilityNotice(toolChanges, { ptcActive, liveTools }));
        staged.pendingToldTools = toolChanges;
      }
      const skillChanges = diffSignatures(snapshot.skillSignatures, liveSkills);
      if (shouldEmitDeviationNotice(this.toldSkills, this.everToldSkills, skillChanges)) {
        trailingNotices.push(formatSkillAvailabilityNotice(skillChanges));
        staged.pendingToldSkills = skillChanges;
      }
    }

    // 声明随窗口固定，执行入口始终取自本轮，以免继续调用已停用的工具。
    const inlineTools = snapshot.inlineTools.map((tool) => ({
      ...tool,
      parameters: structuredClone(tool.parameters),
      execute:
        liveTools.get(tool.name)?.execute ??
        (async () => ({
          content: [
            {
              type: 'text' as const,
              text: `Tool "${tool.name}" is currently unavailable in this session.`,
            },
          ],
          details: { unavailable: true, toolName: tool.name },
          isError: true,
        })),
    }));
    this.staged = staged;
    return {
      planId: staged.id,
      inlineTools,
      deferredCatalogMessage: snapshot.deferredCatalogMessage,
      skillCatalog: snapshot.skillCatalog,
      agentsFiles: snapshot.agentsFiles.map((file) => ({ ...file })),
      trailingNotices,
    };
  }

  confirmResponse(planId: number, response: { stopReason?: string; contentLength: number }): void {
    const staged = this.staged;
    if (staged?.id !== planId) return;
    this.staged = undefined;
    const valid =
      response.stopReason !== 'error' &&
      (response.stopReason !== 'aborted' || response.contentLength > 0);
    if (!valid) return;
    if (staged.snapshot) this.frozen = staged.snapshot;
    if (staged.pendingToldTools) {
      this.toldTools = staged.pendingToldTools;
      if (this.toldTools.size) this.everToldTools = true;
    }
    if (staged.pendingToldSkills) {
      this.toldSkills = staged.pendingToldSkills;
      if (this.toldSkills.size) this.everToldSkills = true;
    }
  }

  resetWindow(_reason: 'compaction' | 'tree' | 'reload' | 'model' | 'ptc' | 'dispose'): void {
    this.frozen = undefined;
    this.staged = undefined;
    this.toldTools = undefined;
    this.toldSkills = undefined;
    this.everToldTools = false;
    this.everToldSkills = false;
  }
}

export function injectWindowMessages<
  T extends { role: string; content?: unknown; timestamp?: number },
>(
  messages: readonly T[],
  options: { deferredCatalogMessage: string; trailingNotices: readonly string[] },
): T[] {
  const result = [...messages];
  const notices = options.trailingNotices.join('\n\n');
  if (notices) {
    const index = messages.findLastIndex((message) => message.role === 'user');
    const user = messages[index];
    if (user && typeof user.content === 'string') {
      result[index] = {
        ...user,
        content: user.content ? `${user.content}\n\n${notices}` : notices,
      };
    } else if (user && Array.isArray(user.content)) {
      result[index] = { ...user, content: [...user.content, { type: 'text', text: notices }] };
    }
  }
  if (options.deferredCatalogMessage) {
    const index = messages.findLastIndex((message) => message.role === 'compactionSummary') + 1;
    result.splice(index, 0, {
      role: 'user',
      content: options.deferredCatalogMessage,
      timestamp: messages[index]?.timestamp ?? messages[index - 1]?.timestamp ?? 0,
    } as T);
  }
  return result;
}
