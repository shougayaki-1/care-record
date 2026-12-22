'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';

import { AppButton } from '@/components/ui/AppButton';

export type CorrectionAttemptLock = Readonly<{ attempted: boolean; begin: () => boolean }>;

/** Keep the no-resend control across a readback of the same case and version. */
export function useCorrectionAttemptLock(): CorrectionAttemptLock {
  const sent = useRef(false);
  const [attempted, setAttempted] = useState(false);
  function begin() {
    if (sent.current) return false;
    sent.current = true;
    setAttempted(true);
    return true;
  }
  return { attempted, begin };
}

export function CorrectionReadbackButton() {
  const router = useRouter();
  const [pending, startReadback] = useTransition();
  return (
    <AppButton type="button" variant="outlined" loading={pending}
      onClick={() => startReadback(() => router.refresh())}>
      最新状態を読み直す
    </AppButton>
  );
}
