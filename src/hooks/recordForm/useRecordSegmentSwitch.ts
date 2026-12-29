'use client';

import { linkPersonalShiftDraft } from '@/features/shifts/personalShiftReturn';
import { recordEntryId, returnToRecordEntry } from './recordSwitchHistory';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { useRouter } from 'next/navigation';
import type { useAsyncRecordAction } from '@/hooks/useAsyncRecordAction';
import type { RecordFormState, ShiftSegmentData } from './types';

type Options = {
  userId?: string | null;
  organizationId?: string;
  clientId: string;
  shiftId: string | null;
  segmentId: string | null;
  draftKey: string;
  shiftQuery?: string;
  currentReportId: string | null;
  shiftSegments: readonly Pick<ShiftSegmentData, 'id'>[];
  isDirty: boolean;
  loading: boolean;
  submitting: boolean;
  formState: Pick<RecordFormState, 'answers'>;
  run: ReturnType<typeof useAsyncRecordAction>['run'];
  externalPending: RefObject<boolean>;
  router: Pick<ReturnType<typeof useRouter>, 'replace' | 'push'>;
  preserveDraft: () => Promise<boolean>;
  startSwitch: (navigate: () => void) => void;
};

type SegmentDrafts = {
  scope: string;
  destinationId: string;
  destinationKey: string;
  sourceId?: string;
  keys: Map<string, string>;
};

/** Remember only keys from this mounted form's own sequence of segment switches. */
export function useRecordSegmentSwitch({
  userId, organizationId, clientId, shiftId, segmentId, draftKey, shiftQuery, currentReportId,
  shiftSegments, isDirty, loading, submitting, formState, run, externalPending, router, preserveDraft, startSwitch,
}: Options) {
  const drafts = useRef<SegmentDrafts | null>(null);
  const generation = useRef({ active: false });
  const scope = JSON.stringify([userId, organizationId, clientId, shiftId]);

  useLayoutEffect(() => {
    const current = { active: true };
    generation.current = current;
    const previous = drafts.current;
    if (previous && (previous.scope !== scope || previous.destinationKey !== draftKey ||
        (!loading && (previous.destinationId !== segmentId || currentReportId)))) {
      drafts.current = null;
    }
    return () => { current.active = false; };
  }, [scope, draftKey, segmentId, currentReportId, loading, isDirty, formState, shiftSegments]);

  async function handleSegmentChange(target: string) {
    if (!userId || !organizationId || !clientId || !shiftId || !draftKey || currentReportId ||
        loading || submitting || externalPending.current || target === segmentId ||
        shiftSegments.length < 2 || !shiftSegments.some(item => item.id === target) ||
        (segmentId && !shiftSegments.some(item => item.id === segmentId))) return;

    const before = generation.current;
    await run(async isCurrent => {
      const unchanged = () => isCurrent() && before.active && !externalPending.current;
      if (!unchanged()) return;
      if (isDirty) {
        const preserved = await preserveDraft().catch(() => false);
        if (!unchanged()) return;
        if (!preserved) throw new Error('Draft preservation failed');
      }
      const previous = drafts.current;
      const continuing = previous?.scope === scope && previous.destinationId === segmentId &&
        previous.destinationKey === draftKey;
      const keys = new Map(continuing ? previous.keys : undefined);
      if (segmentId) keys.set(segmentId, draftKey);
      const destinationKey = keys.get(target) ?? crypto.randomUUID();
      linkPersonalShiftDraft({ userId, organizationId, clientId, shiftId }, draftKey, destinationKey);
      const query = new URLSearchParams({ shiftId, segmentId: target, draftKey: destinationKey });
      const path = `/app/record/${clientId}?${query}` + (shiftQuery ? '&' + shiftQuery : '');
      // An existing destination report replaces its URL and hides the segment
      // selector. Preserve the edited source URL so Back can re-read its draft.
      const push = isDirty && segmentId;
      const sourceId = push ? recordEntryId(clientId, draftKey) : continuing ? previous.sourceId : undefined;
      const traversal = !isDirty && returnToRecordEntry(sourceId, clientId, draftKey, destinationKey);
      if (traversal) await traversal;
      else startSwitch(() => {
        if (push) router.push(path);
        else router.replace(path);
      });
      drafts.current = { scope, destinationId: target, destinationKey, keys, sourceId: traversal ? undefined : sourceId };
    }, {
      errorMessage: '区間を切り替えられませんでした。入力はこの画面に残っています。画面を閉じず、入力内容を確認して「下書き」で保存してください。',
    });
  }

  return { handleSegmentChange };
}
