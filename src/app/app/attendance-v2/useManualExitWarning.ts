'use client';

import { useLayoutEffect } from 'react';

// Only protect a live draft or request. Never persist inputs or retry a write on exit.
export function useManualExitWarning(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);
}
