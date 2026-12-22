import type { UpdateReason, UpdateSnapshot, UpdateStep } from '../contract';

export type UpdateEvent =
  | { type: 'check/started' }
  | { type: 'check/available'; version: string; checkedAt: string }
  | { type: 'check/up-to-date'; checkedAt: string }
  | { type: 'check/failed'; reason: UpdateReason; detail?: string | null }
  | { type: 'download/started' }
  | { type: 'download/progress'; progress: number; transferred?: number; total?: number }
  | { type: 'download/finished' }
  | { type: 'download/failed'; reason: UpdateReason; detail?: string | null }
  | { type: 'install/started' }
  | { type: 'install/failed'; reason: UpdateReason; detail?: string | null };

const CHECKABLE = new Set<UpdateSnapshot['phase']>([
  'idle',
  'up-to-date',
  'available',
  'unsupported',
  'error',
]);

export function initialUpdateState(input: { currentVersion: string }): UpdateSnapshot {
  return {
    revision: 0,
    phase: 'idle',
    currentVersion: input.currentVersion,
    version: null,
    progress: 0,
    transferred: 0,
    total: null,
    checkedAt: null,
    reason: null,
    detail: null,
    failedAt: null,
  };
}

export function failureEvent(
  step: UpdateStep,
  reason: UpdateReason,
  detail: string | null,
): UpdateEvent {
  if (step === 'check') return { type: 'check/failed', reason, detail };
  if (step === 'download') return { type: 'download/failed', reason, detail };
  return { type: 'install/failed', reason, detail };
}

export function reduceUpdate(state: UpdateSnapshot, event: UpdateEvent): UpdateSnapshot {
  switch (event.type) {
    case 'check/started': {
      if (!CHECKABLE.has(state.phase)) return state;
      return { ...state, phase: 'checking', reason: null, detail: null, failedAt: null };
    }

    case 'check/available': {
      if (state.phase !== 'checking') return state;
      return {
        ...state,
        phase: 'available',
        version: event.version,
        progress: 0,
        checkedAt: event.checkedAt,
        reason: null,
        detail: null,
      };
    }

    case 'check/up-to-date': {
      if (state.phase !== 'checking') return state;
      return {
        ...state,
        phase: 'up-to-date',
        version: null,
        progress: 0,
        checkedAt: event.checkedAt,
        reason: null,
        detail: null,
      };
    }

    case 'check/failed': {
      if (state.phase !== 'checking') return state;
      return {
        ...state,
        phase: event.reason === 'not-packaged' ? 'unsupported' : 'error',
        version: null,
        progress: 0,
        reason: event.reason,
        detail: event.detail ?? null,
        failedAt: 'check',
      };
    }

    case 'download/started': {
      if (
        state.phase !== 'available' &&
        !(state.phase === 'error' && state.failedAt === 'download')
      ) {
        return state;
      }
      return {
        ...state,
        phase: 'downloading',
        progress: 0,
        transferred: 0,
        total: null,
        reason: null,
        detail: null,
        failedAt: null,
      };
    }

    case 'download/progress': {
      if (state.phase !== 'downloading') return state;
      if (!Number.isFinite(event.progress)) return state;
      const progress = Math.min(1, Math.max(0, event.progress));
      const transferred =
        event.transferred !== undefined &&
        Number.isFinite(event.transferred) &&
        event.transferred >= 0
          ? event.transferred
          : state.transferred;
      const total =
        event.total !== undefined && Number.isFinite(event.total) && event.total > 0
          ? event.total
          : state.total;
      if (progress === state.progress && transferred === state.transferred && total === state.total)
        return state;
      return { ...state, progress, transferred, total };
    }

    case 'download/finished': {
      if (state.phase !== 'downloading') return state;
      return {
        ...state,
        phase: 'ready',
        progress: 1,
        reason: null,
        detail: null,
        failedAt: null,
      };
    }

    case 'download/failed': {
      if (state.phase !== 'downloading') return state;
      return {
        ...state,
        phase: 'error',
        progress: 0,
        transferred: 0,
        total: null,
        reason: event.reason,
        detail: event.detail ?? null,
        failedAt: 'download',
      };
    }

    case 'install/started': {
      if (state.phase !== 'ready' && !(state.phase === 'error' && state.failedAt === 'install')) {
        return state;
      }
      return { ...state, phase: 'installing', reason: null, detail: null, failedAt: null };
    }

    case 'install/failed': {
      if (state.phase !== 'installing') return state;
      return {
        ...state,
        phase: 'error',
        progress: 0,
        reason: event.reason,
        detail: event.detail ?? null,
        failedAt: 'install',
      };
    }

    default:
      return state;
  }
}
