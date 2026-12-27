'use client';

import { useEffect } from 'react';
import { RecoveryLogoutButton } from './RecoveryLogoutButton';
import styles from './recovery.module.css';

export type RecoveryErrorProps = {
  error: Error & { digest?: string };
  retry: () => void;
};

export function RecoveryError({ error, retry, boundary }: RecoveryErrorProps & { boundary: 'segment' | 'global' }) {
  useEffect(() => {
    // Send only a category and opaque Next digest; messages/stacks may contain care data.
    const kind = /chunk|loading css/i.test(error.message) ? 'chunk' :
      /hydrat/i.test(error.message) ? 'hydration' : 'runtime';
    console.error('[CareRecord recovery]', { boundary, kind, digest: error.digest });
    void fetch('/api/auth/recovery-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ boundary, kind, digest: error.digest }),
      keepalive: true,
    }).catch(() => {});
  }, [error, boundary]);

  return (
    <main className={styles.surface}>
      <h1>画面を表示できませんでした</h1>
      <p>まず「再試行」で画面をもう一度表示してください。保存や送信の途中だった場合は、同じ操作を繰り返す前に最新の状態を確認してください。</p>
      <button type="button" onClick={retry} className={styles.button}>再試行</button>
      <p>表示できない場合はページを再読み込みしてください。未保存の入力が失われることがあります。</p>
      <button type="button" onClick={() => window.location.reload()} className={styles.button}>再読み込み</button>
      <p>それでも解決しない場合はログアウトしてください。続けるには再ログインが必要です。</p>
      <RecoveryLogoutButton attemptClientLogout={false} />
      <p><a href="/api/auth/recover">復旧ページを開く</a></p>
    </main>
  );
}
