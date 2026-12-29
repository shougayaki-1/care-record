'use client';

import { useEffect, useState } from 'react';
import type { ActionResult } from '@/types/actionResult';
import { readActionResult } from '@/utils/actionResult';

type Conditions = Record<'provider' | 'processing' | 'region' | 'retention' | 'secondary_use' | 'notice', string>;
type Control = { enabled: boolean; conditions: Conditions | null };
type ReadControl = (organizationId: string) => Promise<ActionResult<Control>>;

// Each settings panel is keyed by organization and owns its own draft and retry.
export function useMcpControlRead(organizationId: string, read: ReadControl) {
  const [conditions, setConditions] = useState<Conditions>({
    provider: '', processing: '', region: '', retention: '', secondary_use: '', notice: '',
  });
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void readActionResult(read(organizationId)).then(result => {
      if (!active) return;
      if (result.conditions) setConditions(result.conditions);
      setEnabled(result.enabled);
      setLoading(false);
    }).catch(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [organizationId, read, attempt]);

  function retryLoad() {
    if (loading || enabled !== null) return;
    setLoading(true);
    setAttempt(previous => previous + 1);
  }

  return { enabled, setEnabled, conditions, setConditions, loading, retryLoad };
}
