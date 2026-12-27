'use client';

import { createContext } from 'react';

export type RecordMenuGuard = (path: string) => boolean;

// One registry per shell. Never persist record contents or pending destinations.
export function createRecordMenuGuard() {
  let current: RecordMenuGuard | null = null;
  return {
    register(guard: RecordMenuGuard) {
      current = guard;
      return () => { if (current === guard) current = null; };
    },
    shouldBlock(path: string) {
      return current?.(path) ?? false;
    },
  };
}

export const RecordMenuGuardContext = createContext<ReturnType<typeof createRecordMenuGuard> | null>(null);
