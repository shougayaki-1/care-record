'use client';

import { createContext } from 'react';

export type RecordMenuGuard = (path: string) => boolean;

// One registry per shell. Never persist record contents or pending destinations.
export function createRecordMenuGuard() {
  let current: { guard: RecordMenuGuard; pending: () => boolean } | null = null;
  return {
    register(guard: RecordMenuGuard, pending = () => false) {
      const registration = { guard, pending };
      current = registration;
      return () => { if (current === registration) current = null; };
    },
    // Notification actions must revalidate their own destination on retry.
    hasPendingRecord() {
      return current?.pending() ?? false;
    },
    shouldBlock(path: string) {
      return current?.guard(path) ?? false;
    },
  };
}

export const RecordMenuGuardContext = createContext<ReturnType<typeof createRecordMenuGuard> | null>(null);
