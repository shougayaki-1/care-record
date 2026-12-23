'use client';

import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { usePathname } from 'next/navigation';
import { Alert, Box, Button, CircularProgress, Stack } from '@/components/ui/mui';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { setLastOrganization } from '@/app/actions/user';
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

type NotificationWorkspaceTarget = Readonly<{ organizationId: string; userId: string }>;

type WorkspaceContextType = {
  currentOrg: Workspace | null;
  orgList: Workspace[];
  switchOrg: (orgId: string) => void;
  refreshWorkspace: () => Promise<void>;
  refreshWorkspaceForNotification?: (target: NotificationWorkspaceTarget) => Promise<boolean>;
  userId: string | null;
  loading: boolean;
  status: WorkspaceLoadStatus;
  errorMessage: string | null;
};

const WorkspaceContext = createContext<WorkspaceContextType | undefined>(undefined);

export const WorkspaceProvider = ({ children }: { children: React.ReactNode }) => {
  const pathname = usePathname();
  const shouldLoadWorkspace = pathname.startsWith('/app') || pathname.startsWith('/super-admin');
  const fetchSeq = useRef(0);
  const notificationRefreshSeq = useRef(0);
  const initialSessionHandled = useRef(false);
  const loadedWorkspaceUserId = useRef<string | null>(null);
  const [currentOrg, setCurrentOrg] = useState<Workspace | null>(null);
  const [orgList, setOrgList] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(shouldLoadWorkspace);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [status, setStatus] = useState<WorkspaceLoadStatus>(shouldLoadWorkspace ? 'loading' : 'session_expired');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);

  const fetchWorkspaces = useCallback(async (knownSession?: Session | null, notification?: NotificationWorkspaceTarget) => {
    // A linked notification needs a verified selection, not the normal
    // loading/recovery screen (which would unmount the notification retry).
    const notificationSeq = notification ? ++notificationRefreshSeq.current : null;
    const seq = notification ? fetchSeq.current : ++fetchSeq.current;
    const isCurrent = () => seq === fetchSeq.current
      && (!notification || notificationSeq === notificationRefreshSeq.current);
    if (!notification) {
      initialSessionHandled.current = true;
      setLoadAttempt(seq);
    }
    try {
      if (!notification) {
        setLoading(true);
        setStatus('loading');
        setErrorMessage(null);
      }
      const sessionResult = knownSession === undefined
        ? await supabase.auth.getSession()
        : { data: { session: knownSession }, error: null };
      const { data: { session }, error: sessionError } = sessionResult;
      if (sessionError) throw sessionError;
      if (notification && (!isCurrent() || session?.user.id !== notification.userId)) return false;
      if (!session?.user) {
        if (!isCurrent()) return;
        loadedWorkspaceUserId.current = null;
        setOrgList([]);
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
      if (!notification) setUserId(session.user.id);

      if (memberError || profileError) {
        if (notification || !isCurrent()) return;
        loadedWorkspaceUserId.current = null;
        console.error('Workspace lookup failed', { memberError, profileError });
        const authErr = memberError || profileError;
        if (authErr?.code === 'PGRST301' || authErr?.code === 'PGRST302') {
          setOrgList([]);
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
        if (notification || !isCurrent()) return;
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
        if (notification || !isCurrent()) return;
        loadedWorkspaceUserId.current = session.user.id;
        setOrgList([]);
        setCurrentOrg(null);
        setStatus('no_membership');
        return;
      }

      if (!isCurrent()) return;
      const selected = list.find(o => o.id === profile?.last_organization_id);
      if (notification && (selected?.id !== notification.organizationId
        || loadedWorkspaceUserId.current !== notification.userId)) return false;
      setOrgList(list);
      setCurrentOrg(selected ?? list[0]);
      loadedWorkspaceUserId.current = session.user.id;
      setStatus('ready');
      return true;
    } catch (error) {
      if (notification || !isCurrent()) return;
      loadedWorkspaceUserId.current = null;
      console.error('Workspace fetch error:', error);
      setStatus('error');
      setErrorMessage('所属情報を取得できませんでした。時間をおいて再試行してください。');
    } finally {
      if (!notification && isCurrent()) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!shouldLoadWorkspace) {
      fetchSeq.current += 1;
      loadedWorkspaceUserId.current = null;
      queueMicrotask(() => {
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
        // Keep the current page mounted when the loaded workspace belongs to that user.
        if (event !== 'INITIAL_SESSION' && session?.user.id === loadedWorkspaceUserId.current) return;
        const eventId = ++eventSequence;
        // Invalidate the previous lookup before scheduling the next one.
        const seq = ++fetchSeq.current;
        // Authの内部ロック解放後に読み込む。コールバック内でAuth APIを再入させない。
        setTimeout(() => {
          if (subscribed && eventSequence === eventId && fetchSeq.current === seq) void fetchWorkspaces(session);
        }, 0);
      } else if (event === 'SIGNED_OUT') {
        const eventId = ++eventSequence;
        const seq = ++fetchSeq.current;
        initialSessionHandled.current = true;
        loadedWorkspaceUserId.current = null;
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
            if (currentSession) {
              await fetchWorkspaces(currentSession);
              return;
            }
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
  }, [fetchWorkspaces, shouldLoadWorkspace]);

  // Bound both the initial auth event wait and all workspace requests. A timed-out
  // request must not overwrite a later retry when it eventually resolves.
  useEffect(() => {
    if (!shouldLoadWorkspace || !loading) return;
    const timer = setTimeout(() => {
      if (fetchSeq.current !== loadAttempt) return;
      fetchSeq.current += 1;
      initialSessionHandled.current = true;
      loadedWorkspaceUserId.current = null;
      setCurrentOrg(null);
      setOrgList([]);
      setStatus('error');
      setErrorMessage('所属情報の確認がタイムアウトしました。通信状況を確認して再試行してください。');
      setLoading(false);
    }, 15000);
    return () => clearTimeout(timer);
  }, [loading, shouldLoadWorkspace, loadAttempt]);

  const refreshWorkspace = useCallback(async () => {
    await fetchWorkspaces();
  }, [fetchWorkspaces]);

  const refreshWorkspaceForNotification = useCallback(async (target: NotificationWorkspaceTarget) => {
    if (loading || status !== 'ready' || loadedWorkspaceUserId.current !== target.userId) return false;
    return (await fetchWorkspaces(undefined, target)) === true;
  }, [fetchWorkspaces, loading, status]);

  const switchOrg = useCallback(async (orgId: string) => {
    const target = orgList.find(o => o.id === orgId);
    if (target) {
      try {
        await readActionResult(setLastOrganization(orgId));
        setCurrentOrg(target);
        window.location.href = '/app';
      } catch (error) {
        setStatus(needsActionRecovery(error) ? 'session_expired' : 'error');
        setErrorMessage(getActionErrorMessage(error));
      }
    }
  }, [orgList]);

  const contextValue = useMemo(() => ({
    currentOrg,
    orgList,
    switchOrg,
    refreshWorkspace,
    refreshWorkspaceForNotification,
    userId,
    loading,
    status,
    errorMessage,
  }), [currentOrg, orgList, switchOrg, refreshWorkspace, refreshWorkspaceForNotification, userId, loading, status, errorMessage]);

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
    <WorkspaceContext.Provider value={contextValue}>
      {children}
    </WorkspaceContext.Provider>
  );
};

export const useWorkspace = () => {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('useWorkspace must be used within a WorkspaceProvider');
  return context;
};
