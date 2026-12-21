'use client';

import { useLayoutEffect, useRef } from 'react';
import { useConfirm, type ConfirmOptions } from '@/components/ui/ConfirmProvider';

// The layout's dialog can outlive this organization settings panel. Return
// the signal so callers can check it immediately before invoking a write.
export function useMcpControlConfirmation(organizationId: string) {
  const confirm = useConfirm();
  const lifetime = useRef<AbortSignal | null>(null);

  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller.signal;
    return () => controller.abort();
  }, [organizationId]);

  return async (options: ConfirmOptions): Promise<AbortSignal | null> => {
    const signal = lifetime.current;
    if (!signal || signal.aborted) return null;
    return await confirm(options) ? signal : null;
  };
}
