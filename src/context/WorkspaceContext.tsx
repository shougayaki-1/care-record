'use client';

import { readActionResult } from '@/utils/actionResult';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { usePathname } from 'next/navigation';
import { Alert, Box, Button, CircularProgress, Stack } from '@/components/ui/mui';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { setLastOrganization } from '@/app/actions/user';
import { navigateWorkspace } from './workspaceNavigation';
import { decodeJwtPayload } from '@/utils/jwt';
import { invalidateWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { clearStatisticsRecordReturn } from '@/utils/statisticsRecordReturn';
import { clearReportListRecordReturn } from '@/utils/reportListRecordReturn';
import { getNotificationLink } from '@/lib/notifications/model';
import { FULL_PERMISSIONS, mergePermissions, type RolePermissions } from '@/utils/permissions';

export type OrganizationRole = 'owner' | 'member';

export type Workspace = {
  id: string;
  name: string;
  role: OrganizationRole;
  effectivePermissions: RolePermissions;
};

// Supabaseからの返り値の型定義
export type WorkspaceLoadStatus = 'loading' | 'ready' | 'no_membership' | 'session_expired' | 'forbidden' | 'error';

type WorkspaceSelection = Readonly<{ organizationId: string; userId: string }>;
type NotificationWorkspaceTarget = WorkspaceSelection & Readonly<{ link: string; isActive: () => boolean }>;
type SelectionReadback = WorkspaceSelection & Readonly<{ isCurrent: () => boolean }>;

type WorkspaceContextType = {
  currentOrg: Workspace | null;
  orgList: Workspace[];
  switchOrg: (orgId: string) => void;
  refreshWorkspace: () => Promise<void>;
  selectWorkspaceForNotification?: (target: NotificationWorkspaceTarget) => Promise<boolean>;
  workspaceSelectionPending?: boolean;
  userId: string | null;
  loading: boolean;
  status: WorkspaceLoadStatus;
  errorMessage: string | null;
};

// This is only a UI continuity key, never an authentication decision. The
// protected route and RLS still independently verify the session.
function sessionIdentity(session: Session | null | undefined): string | null {
  const claims = session?.access_token ? decodeJwtPayload(session.access_token) : null;
  const sessionId = claims?.session_id;
  return session?.user?.id && claims?.sub === session.user.id && typeof sessionId === 'string'
    && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(sessionId)
    ? JSON.stringify([session.user.id, sessionId]) : null;
}

const WorkspaceContext = createContext<WorkspaceContextType | undefined>(undefined);

export const WorkspaceProvider = ({ children }: { children: React.ReactNode }) => {
  const pathname = usePathname();
  const shouldLoadWorkspace = pathname.startsWith('/app') || pathname.startsWith('/super-admin');
  const fetchSeq = useRef(0);
  const selectionIntent = useRef(0);
  const selectionTail = useRef<Promise<unknown>>(Promise.resolve());
  const confirmedOrg = useRef<string | null>(null);
  const outstandingSelections = useRef(0);
  const selectionAuthRecoveryRequired = useRef(false);
  const selectionNavigationPending = useRef(false);
  const [workspaceSelectionPending, setWorkspaceSelectionPending] = useState(false);
  const initialSessionHandled = useRef(false);
  const loadedWorkspaceUserId = useRef<string | null>(null);
  const activeSessionIdentity = useRef<string | null>(null);
  const [sessionGeneration, setSessionGeneration] = useState(0);

  const invalidateSession = useCallback((identity: string | null) => {
    invalidateWorkspaceSession();
    activeSessionIdentity.current = identity;
    loadedWorkspaceUserId.current = null;
    clearStatisticsRecordReturn();
    clearReportListRecordReturn();
    setSessionGeneration(value => value + 1);
  }, []);
  const [currentOrg, setCurrentOrg] = useState<Workspace | null>(null);
  const [orgList, setOrgList] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(shouldLoadWorkspace);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [status, setStatus] = useState<WorkspaceLoadStatus>(shouldLoadWorkspace ? 'loading' : 'session_expired');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);

  const fetchWorkspaces = useCallback(async (knownSession?: Session | null, selection?: SelectionReadback) => {
    // Selection readback keeps the notification header mounted and protected
    // page content withheld. Normal authentication recovery is unchanged.
    const seq = selection ? fetchSeq.current : ++fetchSeq.current;
    const isCurrent = () => seq === fetchSeq.current && (!selection || selection.isCurrent());
    if (!selection) {
      selectionNavigationPending.current = false;
      setWorkspaceSelectionPending(false);
      initialSessionHandled.current = true;
      setLoadAttempt(seq);
    }
    try {
      if (!selection) {
        setLoading(true);
        setStatus('loading');
        setErrorMessage(null);
      }
      const sessionResult = knownSession === undefined
        ? await supabase.auth.getSession()
        : { data: { session: knownSession }, error: null };
      const { data: { session }, error: sessionError } = sessionResult;
      if (sessionError) throw sessionError;
      if (!isCurrent()) return;
      const identity = sessionIdentity(session);
      if (selection && (session?.user.id !== selection.userId || !identity || identity !== activeSessionIdentity.current)) return;
      if (!selection && (!identity || identity !== activeSessionIdentity.current)) invalidateSession(identity);
      if (!session?.user || !identity) {
        if (!isCurrent()) return;
        loadedWorkspaceUserId.current = null;
        setOrgList([]);
        confirmedOrg.current = null;
        setCurrentOrg(null);
        setUserId(null);
        setStatus('session_expired');
        setErrorMessage('セッションを確認できませんでした。再度ログインしてください。');
        return;
      }

      // 保護されたルートの Proxy がセッション活動と失効を検証する。
      // ログイン時には活動記録を登録済みなので、画面初期化時の再登録は不要。
      // 本人のJWTを使ったRLS付きクエリ。Server ActionのCookie反映競合を避ける。
      // organization_member_roles を JOIN することで 3RTT → 2RTT に削減。
      const [{ data: members, error: memberError }, { data: profile, error: profileError }] = await Promise.all([
        supabase
          .from('organization_members')
          .select('organization_id, role, organizations!inner(id, name), organization_member_roles(organization_roles(permissions))')
          .eq('user_id', session.user.id),
        supabase
          .from('profiles')
          .select('last_organization_id')
          .eq('id', session.user.id)
          .maybeSingle(),
      ]);

      if (!isCurrent()) return;
      if (!selection) setUserId(session.user.id);

      if (memberError || profileError) {
        if (selection || !isCurrent()) return;
        loadedWorkspaceUserId.current = null;
        console.error('Workspace lookup failed', { memberError, profileError });
        const authErr = memberError || profileError;
        if (authErr?.code === 'PGRST301' || authErr?.code === 'PGRST302') {
          setOrgList([]);
          confirmedOrg.current = null;
          setCurrentOrg(null);
          setUserId(null);
          setStatus('session_expired');
          setErrorMessage('セッションを確認できませんでした。再度ログインしてください。');
        } else {
          setStatus('error');
          setErrorMessage('所属情報を取得できませんでした。時間をおいて再試行してください。');
        }
        return;
      }

      const parsedMembers = (members ?? []).map((member) => {
        const organization = Array.isArray(member.organizations)
          ? member.organizations[0]
          : member.organizations;
        const role = member.role as string;
        const memberRoles = member.organization_member_roles ?? [];
        return { organization, role, memberRoles };
      });

      if (parsedMembers.some(({ organization, role }) => !organization || !['owner', 'member'].includes(role))) {
        if (selection || !isCurrent()) return;
        loadedWorkspaceUserId.current = session.user.id;
        setStatus('forbidden');
        setErrorMessage('所属情報または権限設定に不整合があります。管理者へ連絡してください。');
        return;
      }

      const list: Workspace[] = [];
      for (const { organization, role, memberRoles } of parsedMembers) {
        const rolePerms: RolePermissions[] = memberRoles.flatMap((omr) => {
          const orgRole = Array.isArray(omr.organization_roles) ? omr.organization_roles[0] : omr.organization_roles;
          if (!orgRole?.permissions) return [];
          return [orgRole.permissions as RolePermissions];
        });
        const effectivePermissions = role === 'owner' ? FULL_PERMISSIONS : mergePermissions(rolePerms);

        list.push({ id: organization.id, name: organization.name, role: role as OrganizationRole, effectivePermissions });
      }

      if (list.length === 0) {
        if (selection || !isCurrent()) return;
        loadedWorkspaceUserId.current = session.user.id;
        setOrgList([]);
        confirmedOrg.current = null;
        setCurrentOrg(null);
        setStatus('no_membership');
        return;
      }

      if (!isCurrent()) return;
      const selected = list.find(o => o.id === profile?.last_organization_id);
      if (selection && (loadedWorkspaceUserId.current !== selection.userId || !selected)) return;
      const target = selected ?? list[0];
      confirmedOrg.current = target.id;
      setOrgList(list);
      setCurrentOrg(target);
      loadedWorkspaceUserId.current = session.user.id;
      setStatus('ready');
      return !selection || target.id === selection.organizationId;
    } catch (error) {
      if (selection || !isCurrent()) return;
      loadedWorkspaceUserId.current = null;
      console.error('Workspace fetch error:', error);
      setStatus('error');
      setErrorMessage('所属情報を取得できませんでした。時間をおいて再試行してください。');
    } finally {
      if (!selection && isCurrent()) setLoading(false);
    }
  }, [invalidateSession]);

  useEffect(() => {
    if (!shouldLoadWorkspace) {
      fetchSeq.current += 1;
      invalidateWorkspaceSession();
      activeSessionIdentity.current = null;
      loadedWorkspaceUserId.current = null;
      clearStatisticsRecordReturn();
      clearReportListRecordReturn();
      queueMicrotask(() => {
        confirmedOrg.current = null;
        setCurrentOrg(null);
        setOrgList([]);
        setUserId(null);
        setLoading(false);
        setStatus('session_expired');
        setErrorMessage(null);
      });
      return;
    }

    let subscribed = true;
    let eventSequence = 0;
    // INITIAL_SESSIONを初回読み込みの唯一の起点にし、二重取得による状態上書きを防ぐ。
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      console.log(`[WorkspaceProvider] Auth event: ${event}`);
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        // A late initial event must not replace a timeout or a manual retry.
        if (event === 'INITIAL_SESSION' && initialSessionHandled.current) return;
        // A background tab can emit TOKEN_REFRESHED when it becomes active again.
        // Keep the page mounted only for the same verified UI continuity tuple.
        const identity = sessionIdentity(session);
        if (event !== 'INITIAL_SESSION' && identity && identity === activeSessionIdentity.current
          && session?.user.id === loadedWorkspaceUserId.current) return;
        const changedSession = !identity || identity !== activeSessionIdentity.current;
        if (changedSession) {
          invalidateSession(identity);
          setLoading(true);
          setStatus('loading');
        }
        const eventId = ++eventSequence;
        // All actual auth-transition lookups wait for the existing selection
        // tail. The sticky recovery bit survives superseded SIGNED_OUT events
        // and remains until a confirmed fresh document or safe signed-out state.
        if (outstandingSelections.current > 0) selectionAuthRecoveryRequired.current = true;
        const needsReconcile = selectionAuthRecoveryRequired.current;
        const seq = ++fetchSeq.current;
        const stillCurrent = () => subscribed && eventSequence === eventId && fetchSeq.current === seq;
        // Authの内部ロック解放後に読み込む。コールバック内でAuth APIを再入させない。
        setTimeout(() => void (async () => {
          if (!stillCurrent()) return;
          if (needsReconcile) {
            setLoadAttempt(seq);
            setLoading(true);
            setStatus('loading');
            await selectionTail.current;
            if (!stillCurrent()) return;
            selectionAuthRecoveryRequired.current = false;
            if (session?.user) {
              selectionNavigationPending.current = true;
              navigateWorkspace('/app');
              return;
            }
            await fetchWorkspaces(session);
            return;
          }
          await fetchWorkspaces(session);
        })(), 0);
      } else if (event === 'SIGNED_OUT') {
        if (outstandingSelections.current > 0) selectionAuthRecoveryRequired.current = true;
        const eventId = ++eventSequence;
        const seq = ++fetchSeq.current;
        initialSessionHandled.current = true;
        invalidateSession(null);
        setLoadAttempt(seq);
        setLoading(true);
        setStatus('loading');
        // トークン更新中の一時イベントで正常な表示を消さないよう、現在値を再確認する。
        setTimeout(() => void (async () => {
          if (!subscribed || eventSequence !== eventId || fetchSeq.current !== seq) return;
          try {
            const { data: { session: currentSession }, error } = await supabase.auth.getSession();
            if (!subscribed || eventSequence !== eventId || fetchSeq.current !== seq) return;
            if (error) throw error;
            if (selectionAuthRecoveryRequired.current) {
              // No auth-transition path may publish a fresh protected body
              // while a previously selected server action can still commit.
              await selectionTail.current;
              if (!subscribed || eventSequence !== eventId || fetchSeq.current !== seq) return;
              selectionAuthRecoveryRequired.current = false;
              if (currentSession) {
                selectionNavigationPending.current = true;
                navigateWorkspace('/app');
                return;
              }
            }
            if (currentSession) {
              await fetchWorkspaces(currentSession);
              return;
            }
            confirmedOrg.current = null;
            setCurrentOrg(null);
            setOrgList([]);
            setUserId(null);
            loadedWorkspaceUserId.current = null;
            setStatus('session_expired');
            setErrorMessage(null);
          } catch {
            if (!subscribed || eventSequence !== eventId || fetchSeq.current !== seq) return;
            loadedWorkspaceUserId.current = null;
            setStatus('error');
            setErrorMessage('セッションを確認できませんでした。時間をおいて再試行してください。');
          } finally {
            if (subscribed && eventSequence === eventId && fetchSeq.current === seq) setLoading(false);
          }
        })(), 0);
      }
    });

    return () => {
      subscribed = false;
      fetchSeq.current += 1;
      initialSessionHandled.current = false;
      subscription.unsubscribe();
    };
  }, [fetchWorkspaces, invalidateSession, shouldLoadWorkspace]);

  // Bound both the initial auth event wait and all workspace requests. A timed-out
  // request must not overwrite a later retry when it eventually resolves.
  useEffect(() => {
    if (!shouldLoadWorkspace || !loading) return;
    const timer = setTimeout(() => {
      if (fetchSeq.current !== loadAttempt) return;
      fetchSeq.current += 1;
      initialSessionHandled.current = true;
      loadedWorkspaceUserId.current = null;
      confirmedOrg.current = null;
      setCurrentOrg(null);
      setOrgList([]);
      setStatus('error');
      setErrorMessage('所属情報の確認がタイムアウトしました。通信状況を確認して再試行してください。');
      setLoading(false);
    }, 15000);
    return () => clearTimeout(timer);
  }, [loading, shouldLoadWorkspace, loadAttempt]);

  const refreshWorkspace = useCallback(async () => {
    let tail: Promise<unknown>;
    do {
      tail = selectionTail.current;
      await tail;
    } while (tail !== selectionTail.current);
    if (selectionNavigationPending.current) return;
    if (selectionAuthRecoveryRequired.current) {
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (!error) {
          selectionAuthRecoveryRequired.current = false;
          if (session) {
            setWorkspaceSelectionPending(true);
            selectionNavigationPending.current = true;
            navigateWorkspace('/app');
            return;
          }
        }
      } catch { /* normal workspace recovery below */ }
    }
    await fetchWorkspaces();
  }, [fetchWorkspaces]);

  // The persisted workspace selector has one writer at a time within this
  // document. A later user intent supersedes any earlier route navigation;
  // it waits for the in-flight write instead of racing a second server write.
  const enqueueSelection = useCallback((target: WorkspaceSelection, notification?: NotificationWorkspaceTarget) => {
    const intent = ++selectionIntent.current;
    const authGeneration = fetchSeq.current;
    const capturedSession = activeSessionIdentity.current;
    const current = () => intent === selectionIntent.current
      && authGeneration === fetchSeq.current && capturedSession !== null
      && capturedSession === activeSessionIdentity.current && loadedWorkspaceUserId.current === target.userId;
    outstandingSelections.current += 1;
    setWorkspaceSelectionPending(true);
    const work = selectionTail.current.then(async (): Promise<boolean> => {
      if (!current()) return false;
      const previous = confirmedOrg.current;
      let keepProtectedBodyHidden = false;
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (!current()) return false;
        if (error || session?.user.id !== target.userId || sessionIdentity(session) !== capturedSession) {
          setStatus('error');
          setErrorMessage('事業所の選択主体を確認できませんでした。再試行してください。');
          return false;
        }
        let saved = false;
        if (!notification || notification.isActive()) {
          try {
            await readActionResult(setLastOrganization(target.organizationId, target.userId));
            saved = true;
          } catch {
            // Failure can be uncertain. Read the selected workspace back;
            // do not automatically resend or navigate on an unknown result.
          }
        }
        if (!current()) return false;
        const matched = await fetchWorkspaces(undefined, { ...target, isCurrent: current });
        if (!current()) return false;
        if (matched === undefined) {
          // A successful/uncertain write without authoritative readback may
          // have selected another org. Do not expose the old scoped page.
          confirmedOrg.current = null;
          setCurrentOrg(null);
          setOrgList([]);
          setStatus('error');
          setErrorMessage('事業所の選択状態を確認できませんでした。再試行してください。');
          return false;
        }
        if (saved && matched && (!notification || notification.isActive())) {
          keepProtectedBodyHidden = true;
          selectionNavigationPending.current = true;
          navigateWorkspace(notification?.link ?? '/app');
          return true;
        }
        // Dismiss cancels notification navigation, not a server write that
        // has already committed. If the confirmed selector changed, leave
        // the previous deep route for a neutral authenticated app entry.
        if (confirmedOrg.current !== previous) {
          keepProtectedBodyHidden = true;
          selectionNavigationPending.current = true;
          navigateWorkspace('/app');
        } else if (!notification) {
          setStatus('error');
          setErrorMessage('事業所を切り替えられませんでした。再試行してください。');
        }
        return false;
      } catch {
        if (current()) {
          selectionNavigationPending.current = false;
          keepProtectedBodyHidden = false;
          confirmedOrg.current = null;
          setCurrentOrg(null);
          setOrgList([]);
          setStatus('error');
          setErrorMessage('事業所の選択状態を確認できませんでした。再試行してください。');
        }
        return false;
      } finally {
        if (current() && !keepProtectedBodyHidden) setWorkspaceSelectionPending(false);
      }
    });
    const unsettledDone = () => { outstandingSelections.current -= 1; };
    selectionTail.current = work.then(unsettledDone, unsettledDone);
    return work;
  }, [fetchWorkspaces]);

  const selectWorkspaceForNotification = useCallback(async (target: NotificationWorkspaceTarget) => {
    if (loading || status !== 'ready' || loadedWorkspaceUserId.current !== target.userId
      || !getNotificationLink(target.link)) return false;
    return enqueueSelection(target, target);
  }, [enqueueSelection, loading, status]);

  const switchOrg = useCallback(async (orgId: string) => {
    const actor = loadedWorkspaceUserId.current;
    if (orgList.some(o => o.id === orgId) && actor) {
      await enqueueSelection({ organizationId: orgId, userId: actor });
    }
  }, [enqueueSelection, orgList]);

  const contextValue = useMemo(() => ({
    currentOrg,
    orgList,
    switchOrg,
    refreshWorkspace,
    selectWorkspaceForNotification,
    workspaceSelectionPending,
    userId,
    loading,
    status,
    errorMessage,
  }), [currentOrg, orgList, switchOrg, refreshWorkspace, selectWorkspaceForNotification, workspaceSelectionPending, userId, loading, status, errorMessage]);

  if (loading) {
    return <Box height="100vh" display="flex" justifyContent="center" alignItems="center"><CircularProgress /></Box>;
  }

  if (shouldLoadWorkspace && (status === 'error' || status === 'forbidden')) {
    return (
      <Box maxWidth={560} mx="auto" mt={10} px={2}>
        <Stack spacing={2} alignItems="center">
          <Alert severity={status === 'forbidden' ? 'warning' : 'error'} sx={{ width: '100%' }}>
            {errorMessage || '所属情報を確認できませんでした。'}
          </Alert>
          <Button variant="contained" onClick={() => void refreshWorkspace()}>再試行</Button>
          <RecoveryLogoutButton />
        </Stack>
      </Box>
    );
  }

  return (
    <WorkspaceContext.Provider key={sessionGeneration} value={contextValue}>
      {children}
    </WorkspaceContext.Provider>
  );
};

export const useWorkspace = () => {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('useWorkspace must be used within a WorkspaceProvider');
  return context;
};
