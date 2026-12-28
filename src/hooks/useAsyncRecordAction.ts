'use client';

import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ActionResultError, getActionErrorMessage } from '@/utils/actionResult';
import { useToast } from '@/components/ui/ToastProvider';

type Severity = 'success' | 'warning' | 'error' | 'info';
type Options<T> = {
  /** Cheap synchronous validation before confirming or disabling form controls. */
  preflight?: () => boolean;
  confirm?: () => Promise<boolean>;
  successMessage?: string | ((value: T) => string | null);
  successSeverity?: Severity | ((value: T) => Severity);
  errorMessage: string | ((error: unknown) => string);
};
type Outcome<T> = { ok: true; value: T } | { ok: false; reason: 'busy' | 'cancelled' | 'invalid' | 'error' };

/** UI lifecycle only. Persistence/refetch stays in #34's commitRecordChange. */
export function useAsyncRecordAction(scope = '') {
  const { showToast, dismissToast } = useToast();
  const locked = useRef(false);
  const mounted = useRef(true);
  const sessionLifetime = useRef(captureWorkspaceSession());
  const activeScope = useRef(scope);
  const scopeGeneration = useRef(0);
  const attempts = useRef(new Map<string, { fingerprint: string; key: string }>());
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ scope: string; message: string; cause: unknown } | null>(null);
  const error = failure?.scope === scope ? failure.message : null;
  useEffect(() => {
    mounted.current = true;
    activeScope.current = scope;
    scopeGeneration.current += 1;
    return () => { mounted.current = false; };
  }, [scope]);
  const isRunning = useCallback(() => locked.current, []);
  const clearError = useCallback(() => setFailure(null), []);
  const attemptKey = useCallback((id: string, payload: unknown) => {
    const fingerprint = JSON.stringify(payload);
    const previous = attempts.current.get(id);
    if (previous?.fingerprint === fingerprint) return previous.key;
    const key = crypto.randomUUID();
    attempts.current.set(id, { fingerprint, key });
    return key;
  }, []);
  const finishAttempt = useCallback((id: string) => { attempts.current.delete(id); }, []);
  const run = useCallback(async <T,>(operation: (isCurrent: () => boolean) => Promise<T>, options: Options<T>): Promise<Outcome<T>> => {
    // Lock before the first await, including a confirmation dialog.
    if (locked.current) return { ok: false, reason: 'busy' };
    if (!mounted.current || sessionLifetime.current.aborted) return { ok: false, reason: 'cancelled' };
    const requestScope = scope;
    const requestGeneration = scopeGeneration.current;
    const isCurrent = () => !sessionLifetime.current.aborted && mounted.current && activeScope.current === requestScope && scopeGeneration.current === requestGeneration;
    locked.current = true;
    setFailure(null);
    dismissToast?.();
    try {
      if (options.preflight && !options.preflight()) return { ok: false, reason: 'invalid' };
      setPending(true);
      if (options.confirm && !await options.confirm()) return { ok: false, reason: 'cancelled' };
      if (!isCurrent()) return { ok: false, reason: 'cancelled' };
      const value = await operation(isCurrent);
      if (!isCurrent()) return { ok: false, reason: 'cancelled' };
      const message = typeof options.successMessage === 'function' ? options.successMessage(value) : options.successMessage;
      const severity = typeof options.successSeverity === 'function' ? options.successSeverity(value) : options.successSeverity ?? 'success';
      if (mounted.current && message) showToast(message, severity);
      return { ok: true, value };
    } catch (cause) {
      const fallback = typeof options.errorMessage === 'function' ? options.errorMessage(cause) : options.errorMessage;
      const message = cause instanceof ActionResultError && cause.code !== 'UNEXPECTED_ERROR' ? getActionErrorMessage(cause) : fallback;
      if (isCurrent()) {
        setFailure({ scope: requestScope, message, cause });
        showToast(message, 'error');
      }
      return { ok: false, reason: 'error' };
    } finally {
      locked.current = false;
      if (mounted.current) setPending(false);
    }
  }, [dismissToast, scope, showToast]);
  return { pending, error, errorCause: failure?.scope === scope ? failure.cause : null, run, isRunning, clearError, attemptKey, finishAttempt };
}
