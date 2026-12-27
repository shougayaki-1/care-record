'use client';

import { createContext } from 'react';

// Workspace changes use the existing authorized selector, never a synthetic URL.
export type RecordMenuTarget = string | (() => void);
export type RecordMenuGuard = (target: RecordMenuTarget) => boolean;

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
    shouldBlock(target: RecordMenuTarget) {
      return current?.guard(target) ?? false;
    },
  };
}

export const RecordMenuGuardContext = createContext<ReturnType<typeof createRecordMenuGuard> | null>(null);
