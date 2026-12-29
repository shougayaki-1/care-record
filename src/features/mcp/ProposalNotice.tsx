'use client';

import { useEffect, useRef } from 'react';
import { AppButton } from '@/components/ui';
import { Alert } from '@/components/ui/mui';

export function ProposalNotice({ phase, onLookup }: {
  phase: 'unknown' | 'pending' | 'unavailable' | 'initial';
  onLookup: () => void;
}) {
  const lookup = useRef<HTMLButtonElement>(null);
  useEffect(() => { lookup.current?.focus(); }, []);
  return <>
    <Alert id="proposal-notice" severity="warning">
      {phase === 'unknown' ? '処理が完了したか分かりません。再送せず結果を確認してください。'
        : phase === 'pending' ? '確認待ちですが、先の送信が未到達とは確定できません。再送せず、結果を再確認してください。'
        : phase === 'unavailable' ? '処理結果を確認できませんでした。再送せず再照会し、解決しない場合は管理者にご相談ください。'
        : '案を読み込めませんでした。再度読み込めない場合は管理者にご相談ください。'}
    </Alert>
    <AppButton ref={lookup} aria-describedby="proposal-notice" onClick={onLookup}>
      {phase === 'initial' ? '案を再読み込み' : '結果を確認'}
    </AppButton>
  </>;
}
