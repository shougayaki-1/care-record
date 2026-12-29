'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ProposalNotice } from './ProposalNotice';
import { Alert } from '@/components/ui/mui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { ActionResultError } from '@/utils/actionResult';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';

type Review = {
  status: string;
  proposal_id?: string;
  references?: { organization: { id: string } };
};
type State<R, T> =
  | { phase: 'reading' | 'unavailable'; original?: R }
  | { phase: 'unknown' | 'pending'; original: R }
  | { phase: 'ready' | 'saving'; review: R; previous?: R }
  | { phase: 'done'; review: R; result: T }
  | { phase: 'blocked'; message: string };

// A remount in this session must not turn a lost response into a new write.
// Keep only proposal identities, never names or proposal contents.
const attempted = new WeakMap<AbortSignal, Set<string>>();

export function useProposalScope(id: string) {
  const { currentOrg, userId, workspaceSelectionPending, loading } = useWorkspace();
  if (!currentOrg || !userId || workspaceSelectionPending || loading) return null;
  return JSON.stringify([userId, currentOrg.id, id]);
}

export function useProposalReview<R extends Review, T>(
  id: string,
  read: (id: string) => Promise<R>,
  write: (id: string) => Promise<T>,
  matches: (original: R, response: R | T) => boolean,
) {
  const { currentOrg } = useWorkspace();
  const orgId = currentOrg?.id;
  const [state, setState] = useState<State<R, T>>({ phase: 'reading' });
  const [session] = useState(captureWorkspaceSession);
  const live = useRef(false);
  const locked = useRef(false);
  const mismatch = '確認した案と内容が一致しません。再送せず、管理者にご相談ください。';

  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  useEffect(() => {
    if (state.phase !== 'reading' || session.aborted) return;
    let active = true;
    const original = state.original;
    void read(id).then(review => {
      if (!active || session.aborted) return;
      if ((review.status === 'confirmation_required' && !review.proposal_id) ||
          (review.proposal_id && review.proposal_id !== id) ||
          (review.references && review.references.organization.id !== orgId)) {
        setState({ phase: 'blocked', message: mismatch });
      } else if (review.status === 'confirmation_required' && (original || attempted.get(session)?.has(id))) {
        // An unchanged snapshot cannot exclude a request still in flight.
        setState(original && JSON.stringify(original) !== JSON.stringify(review)
          ? { phase: 'blocked', message: mismatch }
          : { phase: 'pending', original: review });
      } else if (original && !['expired', 'changed'].includes(review.status) && !matches(original, review)) {
        setState({ phase: 'blocked', message: mismatch });
      } else {
        const previous = ['expired', 'changed'].includes(review.status) ? undefined : original;
        setState({ phase: 'ready', review, previous });
      }
    }).catch(() => {
      if (active && !session.aborted) setState({ phase: 'unavailable', original });
    });
    return () => { active = false; };
  }, [id, orgId, read, matches, state, session]);

  async function submit(ask?: () => Promise<boolean>) {
    if (state.phase !== 'ready' || state.review.status !== 'confirmation_required' || locked.current || !live.current) return;
    if (session.aborted) return;
    const original = state.review;
    locked.current = true;
    setState({ phase: 'saving', review: original });
    try {
      const allowed = !ask || await ask();
      if (!live.current || session.aborted) return;
      if (!allowed) {
        locked.current = false;
        setState({ phase: 'ready', review: original });
        return;
      }
      const ids = attempted.get(session) ?? new Set<string>();
      if (ids.has(id)) {
        setState({ phase: 'pending', original });
        return;
      }
      ids.add(id);
      attempted.set(session, ids);
      const result = await write(id);
      if (!live.current || session.aborted) return;
      setState(matches(original, result)
        ? { phase: 'done', review: original, result }
        : { phase: 'unknown', original });
    } catch (error) {
      if (!live.current || session.aborted) return;
      if (error instanceof ActionResultError && ['VALIDATION_ERROR', 'VERSION_CONFLICT'].includes(error.code)) {
        setState({ phase: 'blocked', message: error.message });
      } else {
        setState({ phase: 'unknown', original });
      }
    }
  }

  let notice = null;
  if (state.phase === 'blocked') {
    notice = <Alert severity="warning">{state.message}</Alert>;
  } else if (state.phase === 'unknown' || state.phase === 'unavailable' || state.phase === 'pending') {
    const original = state.original;
    notice = <ProposalNotice phase={original ? state.phase : 'initial'}
      onLookup={() => setState({ phase: 'reading', original })} />;
  }
  return {
    review: 'review' in state ? state.review : null,
    previous: state.phase === 'ready' ? state.previous : undefined,
    result: state.phase === 'done' ? state.result : null,
    loading: state.phase === 'reading', saving: state.phase === 'saving',
    notice, submit,
  };
}
