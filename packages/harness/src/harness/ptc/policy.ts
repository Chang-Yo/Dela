import type { HarnessToolDescriptor } from '../contracts';

export const PTC_DIRECT_ONLY_TOOL_NAMES = new Set([
  'run_code',
  'tool_search',
  'mcp_invoke',
  'skill',
  'task',
]);
export const READ_ONLY_PARALLEL_TOOL_NAMES = new Set([
  'read',
  'grep',
  'find',
  'ls',
  'web_search',
  'web_fetch',
  'read_document',
  'session_search',
  'session_read',
  'task_output',
  'list_workspace_entries',
  'read_resource',
]);

export function isPtcCallable({ definition }: HarnessToolDescriptor): boolean {
  return !PTC_DIRECT_ONLY_TOOL_NAMES.has(definition.name);
}

export function getSubcallExecutionMode({
  definition,
  sequential,
}: HarnessToolDescriptor): 'parallel' | 'sequential' {
  if (sequential) return 'sequential';
  return definition.annotations?.readOnlyHint === true ||
    READ_ONLY_PARALLEL_TOOL_NAMES.has(definition.name)
    ? 'parallel'
    : 'sequential';
}
