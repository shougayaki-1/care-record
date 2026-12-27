'use client';

import { RecordMenuGuardContext } from '@/context/RecordMenuGuard';
import { readActionResult } from '@/utils/actionResult';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { markNotificationRead } from '@/app/actions/user';
import { NotificationsPopover } from '@/components/ui/NotificationsPopover';
import { useWorkspace } from '@/context/WorkspaceContext';
import { getNotificationLink, type NotificationItem } from '@/lib/notifications/model';

type Destination = { link: string; organizationId: string | null };
type OpenFailure = { id: string; userId: string | null; retry: Destination | null };

function getDestination(notification: NotificationItem): Destination | null {
  const link = getNotificationLink(notification.link_url);
  return link ? { link, organizationId: notification.organization_id ?? null } : null;
}

async function fetchRecentNotifications(userId: string): Promise<NotificationItem[]> {
  const { data, error } = await supabase.from('notifications')
    .select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(20);
  if (error) throw new Error('notification_fetch_failed');
  return (data ?? []).filter(item => item.user_id === userId);
}

export const NotificationsController = React.memo(function NotificationsController({ anchorEl, onClose, onRead, refreshKey }: {
  anchorEl: HTMLElement | null; onClose: () => void; onRead: () => void; refreshKey: number;
}) {
  const [notificationList, setNotificationList] = useState<{ userId: string | null; rows: NotificationItem[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [unverifiedRead, setUnverifiedRead] = useState<string | null>(null);
  const [listAttempt, setListAttempt] = useState(0);
  const [listError, setListError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [openFailure, setOpenFailure] = useState<OpenFailure | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const attempt = useRef<{ key: symbol; userId: string | null } | null>(null);
  const router = useRouter();
  const { currentOrg, userId, selectWorkspaceForNotification, workspaceSelectionPending } = useWorkspace();
  const recordGuard = React.useContext(RecordMenuGuardContext);
  const receiver = useRef(userId);
  const failure = openFailure?.userId === userId ? openFailure : null;
  const retryTarget = failure?.retry;
  const notifications = notificationList?.userId === userId ? notificationList.rows : [];
  useLayoutEffect(() => { receiver.current = userId; }, [userId]);
  useLayoutEffect(() => {
    if (!anchorEl) attempt.current = null;
    return () => { attempt.current = null; };
  }, [anchorEl]);

  useEffect(() => {
    if (!anchorEl || !userId) return;
    let cancelled = false;
    const fetchNotifications = async () => {
      setLoading(true);
      setListError(null);
      setUnverifiedRead(null);
      try {
        const data = await fetchRecentNotifications(userId);
        if (!cancelled) setNotificationList({ userId, rows: data });
      } catch {
        if (!cancelled) {
          setNotificationList(null);
          setListError('通知一覧を取得できませんでした。');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void fetchNotifications();
    return () => { cancelled = true; };
  }, [anchorEl, refreshKey, userId, listAttempt]);

  const handleClose = () => {
    attempt.current = null;
    setPendingId(null);
    setReadError(null);
    setUnverifiedRead(null);
    setOpenFailure(null);
    onClose();
  };

  const runOpen = async (id: string, notification?: NotificationItem, retry?: Destination) => {
    if (!anchorEl || !userId || (attempt.current && attempt.current.userId === userId)) return;
    const operation = Symbol();
    attempt.current = { key: operation, userId };
    const active = () => attempt.current?.key === operation && receiver.current === userId;
    setPendingId(id);
    setReadError(null);
    setUnverifiedRead(null);
    if (!retry) setOpenFailure(null);
    let readConfirmed = Boolean(retry || notification?.is_read);
    let destination = retry ?? (notification && getDestination(notification)) ?? null;
    const pauseForRecord = () => {
      if (!destination || !recordGuard?.hasPendingRecord()) return false;
      setReadError('入力中の記録があります。通知一覧を閉じて保存状態を確認してから、もう一度通知を選んでください。');
      return true;
    };
    try {
      if (pauseForRecord()) return;
      if (retry) {
        const rows = await fetchRecentNotifications(userId);
        if (!active()) return;
        setNotificationList({ userId, rows });
        const latest = rows.find(item => item.id === id);
        const latestDestination = latest && getDestination(latest);
        if (!latestDestination || latestDestination.link !== retry.link
          || latestDestination.organizationId !== retry.organizationId) {
          setOpenFailure({ id, userId, retry: null });
          return;
        }
        destination = latestDestination;
      } else if (!readConfirmed) {
        const result = await readActionResult(markNotificationRead(id));
        if (!active()) return;
        readConfirmed = true;
        setNotificationList(previous => previous?.userId === userId
          ? { userId, rows: previous.rows.map(item => item.id === id
            ? { ...item, is_read: true, read_at: result.readAt } : item) }
          : previous);
        onRead();
      }
      // Linkless notifications only change read status. Invalid nonempty
      // links don't become destinations and never get a retry button.
      if (!destination) {
        if (notification?.link_url) setOpenFailure({ id, userId, retry: null });
        return;
      }
      if (pauseForRecord()) return;
      const organizationId = destination.organizationId;
      const changeWorkspace = Boolean(organizationId && organizationId !== currentOrg?.id);
      if (organizationId && (changeWorkspace || retry || workspaceSelectionPending)) {
        if (!selectWorkspaceForNotification || !await selectWorkspaceForNotification({
          organizationId, userId, link: destination.link, isActive: () => active() && !recordGuard?.hasPendingRecord(),
        })) throw new Error('notification_workspace_unavailable');
        // A verified cross-workspace operation uses a clean document, rather
        // than mounting the previous route with the new organization's state.
        if (active()) handleClose();
        return;
      }
      if (!active()) return;
      // This is only a navigation request; the destination decides whether
      // access and the business action are available.
      router.push(destination.link);
      handleClose();
    } catch {
      if (!active()) return;
      if (readConfirmed) setOpenFailure({ id, userId, retry: destination });
      else setUnverifiedRead(userId);
    } finally {
      if (attempt.current?.key === operation) {
        attempt.current = null;
        setPendingId(null);
      }
    }
  };

  const recheck = userId && unverifiedRead === userId && !listError;
  return <NotificationsPopover anchorEl={anchorEl} onClose={handleClose} notifications={notifications}
    loading={Boolean(userId) && loading} error={listError ?? readError ?? (recheck ? '通知の既読状態を確認できませんでした。表示は操作前の状態です。' : null)}
    onRecheckRead={recheck ? () => {
      // AppLayout refreshes the badge and list via refreshKey. Never replay the mutation or link.
      if (attempt.current || receiver.current !== userId) return;
      setUnverifiedRead(null);
      onRead();
    } : undefined}
    onRetryList={listError && userId ? () => setListAttempt(previous => previous + 1) : undefined} pendingId={pendingId} onSelect={notification => void runOpen(notification.id, notification)}
    openFailed={Boolean(failure)} onRetryOpen={failure && retryTarget
      ? () => { void runOpen(failure.id, undefined, retryTarget); } : undefined} />;
});
