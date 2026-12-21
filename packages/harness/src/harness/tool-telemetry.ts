import type { ToolExecutionEndEvent } from '@earendil-works/pi-coding-agent';
import { hostPorts, type ToolTelemetry } from '@dela-agent/platform/ports';

export const TOOL_ERROR_CODES = [
  'EDIT_REQUIRES_READ',
  'TOOL_DISABLED',
  'PERMISSION_DENIED',
  'TOOL_UNAVAILABLE',
  'SKILL_UNAVAILABLE',
  'SKILL_REQUIRED',
  'INVALID_ARGUMENTS',
  'TOOL_NOT_EXECUTED',
  'TOOL_FAILED',
  'CANCELLED',
  'OUTCOME_UNKNOWN',
  'PTC_TOOL_UNAVAILABLE',
  'PTC_TOOL_CALL_LIMIT_EXCEEDED',
  'PTC_TOOL_FAILED',
] as const;

type Call = Pick<ToolExecutionEndEvent, 'toolName' | 'toolCallId' | 'parentToolCallId'>;
export type ToolTelemetryError = (typeof TOOL_ERROR_CODES)[number];

export type { ToolTelemetry } from '@dela-agent/platform/ports';

type Outcome = Call & {
  guardCall?: Call;
  durationMs?: number;
  isError: boolean;
  aborted?: boolean;
  outcomeUnknown?: boolean;
  errorCode?: string;
  skillRequired?: boolean;
};

function key(call: Call) {
  return JSON.stringify([call.parentToolCallId || null, call.toolCallId, call.toolName]);
}

export function createToolTelemetry(
  sessionId: string,
  owner?: (tool: string) => ToolTelemetry['app'],
) {
  const { recordTool } = hostPorts();
  if (!recordTool) return;
  // Pi 在校验阶段立即返回被拦截的调用，已放行的同号调用可能稍后才结束。
  const refused = new Map<string, ToolTelemetryError>();
  const allowed = new Map<string, number>();
  return {
    refuse(call: Call, code: ToolTelemetryError) {
      refused.set(key(call), code);
    },
    allow(call: Call) {
      const id = key(call);
      allowed.set(id, (allowed.get(id) ?? 0) + 1);
    },
    finish(call: Outcome) {
      const id = key(call.guardCall ?? call);
      const refusal = refused.get(id);
      refused.delete(id);
      const approvals = allowed.get(id) ?? 0;
      let permission: ToolTelemetry['permission'] = 'unknown';
      if (refusal || call.skillRequired) {
        if (refusal !== 'INVALID_ARGUMENTS') permission = 'denied';
      } else if (approvals && call.durationMs !== undefined) {
        permission = 'allowed';
        if (approvals === 1) allowed.delete(id);
        else allowed.set(id, approvals - 1);
      }
      let errorCode: ToolTelemetryError | undefined;
      if (refusal) errorCode = refusal;
      else if (call.skillRequired) errorCode = 'SKILL_REQUIRED';
      else if (call.outcomeUnknown) errorCode = 'OUTCOME_UNKNOWN';
      else if (call.aborted) errorCode = 'CANCELLED';
      else if (call.isError)
        errorCode =
          TOOL_ERROR_CODES.find((code) => code === call.errorCode) ??
          (call.durationMs === undefined ? 'TOOL_NOT_EXECUTED' : 'TOOL_FAILED');
      try {
        recordTool({
          sessionId,
          app: owner?.(call.toolName),
          toolName: /^[a-zA-Z0-9_.:-]{1,128}$/.test(call.toolName) ? call.toolName : 'unknown',
          toolCallId: call.toolCallId,
          parentToolCallId: call.parentToolCallId,
          durationMs: call.durationMs ?? 0,
          permission,
          status:
            errorCode === 'OUTCOME_UNKNOWN'
              ? 'unknown'
              : errorCode === 'CANCELLED'
                ? 'cancelled'
                : errorCode
                  ? 'error'
                  : 'ok',
          ...(errorCode && { errorCode }),
        });
      } catch {
        // 诊断写入失败不能改变工具执行结果。
      }
    },
  };
}

export type ObserveTool = NonNullable<ReturnType<typeof createToolTelemetry>>['finish'];
