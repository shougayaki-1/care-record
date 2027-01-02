'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { discardReportAutosave, loadReportAutosave, saveReportAutosave } from '@/app/actions/reports';
import { useToast } from '@/components/ui/ToastProvider';
import { readActionResult } from '@/utils/actionResult';
import { readRecordAutosavePayload } from './recordAutosavePayload';
import type { ActualStaffInput, FormAnswers, ReportStatus, TravelExpense } from './types';

export type RecordAutosaveValues = {
  answers: FormAnswers;
  hasAiDraftSource?: boolean;
  aiFilledFields?: string[];
  selectedHelpers: string[];
  unresolvedHelperNames?: string[];
  actualStaffs: ActualStaffInput[];
  actualServiceTypeId: string;
  startDateTime: string;
  endDateTime: string;
  serviceTime: string;
  travelTime: string;
  travelExpenses: Record<string, TravelExpense>;
};

type RecordAutosaveOptions = {
  scopeKey: string;
  organizationId: string | undefined;
  clientId: string;
  reportId: string | null;
  contentVersionRef?: RefObject<number>;
  draftKey: string;
  /** New shifts, segments and month portions can all have a null report ID. */
  shiftTarget?: string;
  readback?: boolean;
  isOperationRunning?: () => boolean;
  loading: boolean;
  isDirty: boolean;
  submitting: boolean;
  status: ReportStatus | null;
  values: RecordAutosaveValues;
  restore: (payload: Partial<RecordAutosaveValues>) => void;
};

// Restored fields and acknowledged writes keep their immutable input references.
// selectedHelpers is a display list derived from staff IDs and unresolved names.
const inputFields = [
  'answers', 'actualStaffs', 'unresolvedHelperNames', 'actualServiceTypeId',
  'startDateTime', 'endDateTime', 'serviceTime', 'travelTime', 'travelExpenses',
] as const;
type SaveFeedback = 'idle' | 'saving' | 'error' | 'stopped' | {
  scopeKey: string;
  shiftTarget?: string;
  snapshot: Partial<RecordAutosaveValues>;
};
type ScheduledEdit = {
  payload: RecordAutosaveValues;
  started: boolean;
  preserve: () => Promise<boolean>;
};

function sameInput(a: Partial<RecordAutosaveValues>, b: RecordAutosaveValues, allowMissing = false) {
  return inputFields.every(field => a[field] === b[field] || (allowMissing && a[field] === undefined)) &&
    Boolean(a.hasAiDraftSource) === Boolean(b.hasAiDraftSource) &&
    (a.aiFilledFields?.length ?? 0) === (b.aiFilledFields?.length ?? 0) &&
    (a.aiFilledFields ?? []).every((key, i) => key === b.aiFilledFields?.[i]);
}

function newSession(scopeKey = '') {
  return {
    scopeKey, reportId: undefined as string | null | undefined, shiftTarget: undefined as string | undefined, moved: false, committed: false,
    heldDuringOperation: false,
    uncertain: null as RecordAutosaveValues | null, verified: false, edited: false, blocked: false, restored: false,
    edit: null as ScheduledEdit | null,
    confirmed: null as Partial<RecordAutosaveValues> | null,
    revision: 0, pending: Promise.resolve(),
  };
}

/** Private server drafts only; care information must not be persisted in localStorage. */
export function useRecordAutosave({
  scopeKey, organizationId, clientId, reportId, contentVersionRef, draftKey, shiftTarget, readback, isOperationRunning,
  loading, isDirty, submitting, status, values, restore,
}: RecordAutosaveOptions) {
  const { showToast } = useToast();
  // A route can return to a draft while its last write or discard is in flight.
  const pendingByKey = useRef(new Map<string, Promise<boolean>>());
  const sessionRef = useRef(newSession());
  const [feedback, setAutosaveState] = useState<SaveFeedback>('idle');
  const autosaveState = typeof feedback === 'string' ? feedback
    : feedback.scopeKey === scopeKey && feedback.shiftTarget === shiftTarget &&
      sameInput(feedback.snapshot, values, shiftTarget === undefined)
      ? 'saved' as const : 'idle' as const;
  const {
    answers, hasAiDraftSource, aiFilledFields, selectedHelpers, unresolvedHelperNames, actualStaffs, actualServiceTypeId,
    startDateTime, endDateTime, serviceTime, travelTime, travelExpenses,
  } = values;

  const stopAutosave = useCallback(() => {
    sessionRef.current.blocked = true;
    setAutosaveState('stopped');
    showToast('下書きを確認できないため自動保存を停止しました。画面を閉じず、保存先と入力内容を確認してください。', 'warning');
  }, [showToast]);

  useEffect(() => {
    const session = newSession(scopeKey);
    sessionRef.current = session;
    void Promise.resolve().then(() => {
      if (sessionRef.current === session && !session.blocked) setAutosaveState('idle');
    });
    return () => { sessionRef.current = newSession(); };
  }, [scopeKey, organizationId, clientId, draftKey]);

  useEffect(() => {
    const session = sessionRef.current;
    if (loading || !organizationId || status === 'approved' || session.blocked) return;
    if (session.reportId !== undefined) {
      if (session.reportId !== reportId || session.shiftTarget !== shiftTarget) {
        session.moved = true;
        // An ID issued on first commit precedes the canonical URL change.
        if (session.committed && session.reportId === null && reportId !== null) return;
        void Promise.resolve().then(() => {
          if (sessionRef.current === session && !session.blocked) stopAutosave();
        });
      }
      return;
    }
    let cancelled = false;
    session.reportId = reportId;
    session.shiftTarget = shiftTarget;
    const previous = pendingByKey.current.get(draftKey);
    const load = async () => {
      // Wait one microtask so StrictMode's discarded mount never starts a read.
      const cleared = await (previous ?? true);
      if (sessionRef.current !== session) return;
      if (!cleared || session.moved) {
        stopAutosave();
        return;
      }
      const saved = await readActionResult(loadReportAutosave(organizationId, draftKey));
      if (sessionRef.current !== session || session.blocked) return;
      if (saved === null) {
        session.verified = true;
        return;
      }
      // The operation may already hold the synchronous lock before React
      // renders submitting. Never replace its input or let it discard this draft.
      if (isOperationRunning?.()) {
        session.heldDuringOperation = true;
        stopAutosave();
        return;
      }
      // A legacy draft without a base may predate an update to this report.
      // Never relabel it with the latest revision by automatically restoring it.
      const payload = readRecordAutosavePayload(saved?.payload);
      const base = saved?.base_content_revision;
      const wrongBase = base == null
        ? !!reportId && (contentVersionRef?.current ?? 0) > 1
        : !reportId || !Number.isSafeInteger(base) || base < 0 || base !== contentVersionRef?.current;
      // A transition readback must show the authoritative body without applying
      // an older private draft, even if the two documents nominally share an ID.
      if (readback || cancelled || session.edited || !payload || wrongBase ||
          saved.client_id !== clientId || saved.report_id !== reportId || payload.shiftTarget !== shiftTarget ||
          typeof saved.autosave_revision !== 'number' || !Number.isSafeInteger(saved.autosave_revision) ||
          saved.autosave_revision < 0 || saved.autosave_revision === Number.MAX_SAFE_INTEGER) {
        stopAutosave();
        return;
      }
      session.verified = true;
      restore(payload);
      session.confirmed = payload;
      session.revision = saved.autosave_revision;
      session.restored = true;
      setAutosaveState({ scopeKey, shiftTarget, snapshot: payload });
      showToast('入力途中の内容を復元しました', 'info');
    };
    session.pending = load().catch(() => {
      if (sessionRef.current === session) stopAutosave();
    });
    return () => { cancelled = true; };
  }, [organizationId, clientId, reportId, contentVersionRef, status, draftKey, loading, scopeKey, restore, showToast, stopAutosave, shiftTarget, readback, isOperationRunning]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!isDirty || loading || !organizationId || status === 'approved' || session.blocked) {
      session.edit = null;
      return;
    }
    if (session.moved || session.reportId !== reportId || session.shiftTarget !== shiftTarget) {
      void Promise.resolve().then(() => {
        if (sessionRef.current === session && !session.blocked) stopAutosave();
      });
      return;
    }
    session.edited = true;
    // The shared lock cancels the timer. Keep the exact edit available while
    // the user confirms a month switch and we check its destination.
    if (submitting) return;
    session.edit = null;
    const payload = {
      ...(shiftTarget === undefined ? {} : { shiftTarget }),
      ...(hasAiDraftSource ? { hasAiDraftSource } : {}),
      ...(aiFilledFields?.length ? { aiFilledFields } : {}),
      answers, selectedHelpers, actualStaffs, actualServiceTypeId,
      ...(unresolvedHelperNames === undefined ? {} : { unresolvedHelperNames }),
      startDateTime, endDateTime, serviceTime, travelTime, travelExpenses,
    };
    const restored = session.restored;
    session.restored = false;
    // Reopening an acknowledged draft or releasing the switch lock isn't an edit.
    if (session.confirmed && sameInput(session.confirmed, payload)) return;
    if (!restored) setAutosaveState(previous => typeof previous === 'object' ? 'idle' : previous);
    // A failed switch releases the operation lock. That alone is not a new edit.
    if (session.uncertain && sameInput(session.uncertain, payload)) return;
    let cancelled = false;
    let preserving = false;
    let saved = false;
    const enqueue = () => {
      if (edit.started) return;
      edit.started = true;
      // Acknowledgements update the revision even when a newer edit is pending.
      session.pending = session.pending.then(async () => {
        if ((cancelled && !preserving) || sessionRef.current !== session || session.blocked || !session.verified ||
            session.moved || session.reportId !== reportId || session.shiftTarget !== shiftTarget) return;
        const revision = session.revision + 1;
        // A genuinely dispatched edit can create a new private draft after a
        // prior commit. Merely rendering another save callback cannot do so.
        session.committed = false;
        session.confirmed = null;
        setAutosaveState('saving');
        const result = await readActionResult(saveReportAutosave({
          organizationId, clientId, reportId, draftKey, autosaveRevision: revision, payload,
          ...(reportId && contentVersionRef ? { baseContentRevision: contentVersionRef.current } : {}),
        }));
        if (result.saved !== true || result.stale !== false) {
          session.blocked = true;
          if (sessionRef.current === session) stopAutosave();
          return;
        }
        session.uncertain = null;
        session.revision = revision;
        session.confirmed = payload;
        saved = true;
        if (sessionRef.current === session) setAutosaveState({ scopeKey, shiftTarget, snapshot: payload });
      }).catch(() => {
        session.uncertain = payload;
        if (sessionRef.current === session && !session.blocked) setAutosaveState('error');
      });
      const acknowledged = session.pending.then(() => !session.blocked && !session.uncertain);
      pendingByKey.current.set(draftKey, acknowledged);
      void acknowledged.then(ok => {
        if (ok && pendingByKey.current.get(draftKey) === acknowledged) pendingByKey.current.delete(draftKey);
      });
    };
    const timer = window.setTimeout(enqueue, 3000);
    const edit: ScheduledEdit = {
      payload, started: false,
      preserve: async () => {
        // Reuse the real pending write, including one already sent by the timer.
        // Entering the shared operation lock must not cancel this specific edit.
        preserving = true;
        window.clearTimeout(timer);
        enqueue();
        await session.pending;
        return saved && sessionRef.current === session && !session.moved && !session.blocked;
      },
    };
    session.edit = edit;
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [actualServiceTypeId, actualStaffs, answers, hasAiDraftSource, aiFilledFields, clientId, organizationId, reportId, contentVersionRef, status, draftKey, endDateTime, isDirty, loading, scopeKey, selectedHelpers, serviceTime, submitting, startDateTime, travelExpenses, travelTime, unresolvedHelperNames, stopAutosave, shiftTarget]);

  async function preserveDraft() {
    if (!isDirty) return true;
    const session = sessionRef.current;
    if (!organizationId || loading || submitting || status === 'approved' || session.scopeKey !== scopeKey ||
        session.blocked || session.moved || session.reportId !== reportId || session.shiftTarget !== shiftTarget) return false;
    if (session.confirmed && session.verified && !session.uncertain && sameInput(session.confirmed, values)) return true;
    if (!session.edit || !sameInput(session.edit.payload, values)) return false;
    return session.edit.preserve();
  }

  const discardCommittedAutosave = useCallback(() => {
    const session = sessionRef.current;
    if (!organizationId || session.scopeKey !== scopeKey || session.blocked || session.moved || session.reportId !== reportId || session.shiftTarget !== shiftTarget) return;
    // The replacement session is marked committed before the first cleanup
    // starts. Its cleanup cannot be queued again by another completion callback.
    if (session.committed) return;
    // Discard also addresses a draft by key only. Never delete an unverified target.
    if (!session.verified) {
      stopAutosave();
      return;
    }
    // Retire queued edits immediately. An already dispatched write still decides
    // whether cleanup is safe, even after leaving this record.
    const next = { ...newSession(scopeKey), reportId, shiftTarget, committed: true, verified: true };
    sessionRef.current = next;
    const cleanup = session.pending.then(async () => {
      if (session.blocked || session.uncertain) return false;
      const result = await readActionResult(discardReportAutosave(organizationId, draftKey));
      return result.success === true;
    }).catch(() => false);
    pendingByKey.current.set(draftKey, cleanup);
    next.pending = cleanup.then(cleared => {
      // A failed cleanup may leave the pre-commit payload behind. Keep that
      // key blocked across subsequent route changes on this mounted form.
      if (cleared && pendingByKey.current.get(draftKey) === cleanup) pendingByKey.current.delete(draftKey);
      if (!cleared) {
        next.blocked = true;
        if (sessionRef.current === next) stopAutosave();
      }
    });
    setAutosaveState('idle');
  }, [organizationId, draftKey, scopeKey, reportId, stopAutosave, shiftTarget]);

  const hasHeldDraft = useCallback(() => {
    const session = sessionRef.current;
    return session.scopeKey !== scopeKey || session.heldDuringOperation;
  }, [scopeKey]);

  // External candidate must never replace an existing or still-loading
  // personal draft. Formal saves keep the existing validation path.
  const canAcceptExternalPrefill = useCallback(() => {
    const session = sessionRef.current;
    return session.scopeKey === scopeKey && session.verified && !session.blocked && !session.moved && !session.committed
      && !session.confirmed && !session.uncertain && !session.heldDuringOperation && !session.edit;
  }, [scopeKey]);

  return { autosaveState, discardCommittedAutosave, preserveDraft, hasHeldDraft, canAcceptExternalPrefill };
}
