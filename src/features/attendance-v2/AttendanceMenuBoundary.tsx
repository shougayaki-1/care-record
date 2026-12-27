'use client';

import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { useToast } from '@/components/ui/ToastProvider';
import { RecordMenuGuardContext } from '@/context/RecordMenuGuard';

type Entry = { sending: boolean };
const Drafts = createContext<Set<Entry> | null>(null);

export function useAttendanceMenu(dirty: boolean, sending: boolean) {
  const entries = useContext(Drafts);
  useLayoutEffect(() => {
    if (!entries || (!dirty && !sending)) return;
    const entry = { sending };
    entries.add(entry);
    return () => { entries.delete(entry); };
  }, [entries, dirty, sending]);
}

export function AttendanceMenuBoundary({ children, subject }: { children: ReactNode; subject: '外部勤務' | '訪問勤務' | '勤務の手入力・訂正' | '勤務審査' }) {
  const menu = useContext(RecordMenuGuardContext);
  return menu ? <Guard menu={menu} subject={subject}>{children}</Guard> : <>{children}</>;
}

function Guard({ menu, children, subject }: {
  subject: string;
  menu: NonNullable<React.ContextType<typeof RecordMenuGuardContext>>;
  children: ReactNode;
}) {
  const [entries] = useState(() => new Set<Entry>());
  const confirm = useConfirm();
  const { showToast } = useToast();
  const router = useRouter();
  useLayoutEffect(() => {
    let active = true;
    let asking = false;
    const unregister = menu.register(target => {
      if (asking) return true;
      if (!entries.size) return false;
      const snapshot = [...entries];
      if (snapshot.some(entry => entry.sending)) {
        showToast(subject + 'の処理中です。結果を確認してから移動してください。', 'warning');
        return true;
      }
      asking = true;
      void confirm({
        title: subject + 'の入力を破棄しますか？',
        message: '未提出の入力や確認中の選択内容は保存されません。',
        confirmText: '破棄して移動', confirmColor: 'warning',
      }).then(leave => {
        // A new day, replaced card, or intervening submission invalidates consent.
        if (!active || !leave || entries.size !== snapshot.length || !snapshot.every(entry => entries.has(entry))) return;
        if (typeof target === 'function') target();
        else router.push(target);
      }).catch(() => {
        if (active) showToast('移動できませんでした。入力内容を確認してください。', 'error');
      }).finally(() => { asking = false; });
      return true;
    }, () => entries.size > 0);
    return () => { active = false; unregister(); };
  }, [menu, entries, confirm, router, showToast, subject]);
  return <Drafts.Provider value={entries}>{children}</Drafts.Provider>;
}
