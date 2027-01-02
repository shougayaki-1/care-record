import { useLayoutEffect, useRef, useTransition } from 'react';
import type { useRouter } from 'next/navigation';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { useToast } from '@/components/ui/ToastProvider';
import { prepareHistoryReturn } from './historyReturn';
import { reportSourceReturn } from '@/features/attendance/work/sourceLocation';
import { prepareReportListReadbackReturn } from '@/utils/reportListRecordReturn';
import { prepareStatisticsReadbackReturn } from '@/utils/statisticsRecordReturn';

type Scope = Parameters<typeof prepareStatisticsReadbackReturn>[0];

/** The return hint is consumed once. Keep its destination if navigation is interrupted. */
export function useRecordReadbackReturn(scopeKey: string, router: Pick<ReturnType<typeof useRouter>, 'push'>) {
  const [pending, startTransition] = useTransition();
  const locked = useRef(false);
  const sessionLifetime = useRef(captureWorkspaceSession());
  const { showToast } = useToast();
  const destination = useRef<{ identity: string; resolve: (() => string | null) | null } | null>(null);

  useLayoutEffect(() => {
    destination.current = null;
  }, [scopeKey]);
  useLayoutEffect(() => {
    if (!pending) locked.current = false;
  }, [pending]);

  function navigate(scope: Scope | null) {
    if (locked.current || pending || sessionLifetime.current.aborted) return;
    locked.current = true;
    const identity = JSON.stringify(scope && [
      scope.userId, scope.organizationId, scope.clientId, scope.reportId, scope.draftKey,
    ]);
    if (!destination.current) {
      const resolve = scope ? prepareStatisticsReadbackReturn(scope) ?? prepareReportListReadbackReturn(scope)
        ?? prepareHistoryReturn(scope) ?? (() => reportSourceReturn(scope)) : null;
      destination.current = { identity, resolve };
    }
    const path = destination.current.identity === identity ? destination.current.resolve?.() : null;
    if (!path) {
      showToast('元の表示条件を復元できないため、記録一覧に戻ります。', 'warning');
    }
    startTransition(() => router.push(path ?? '/app/reports'));
  }

  return { pending, navigate };
}
