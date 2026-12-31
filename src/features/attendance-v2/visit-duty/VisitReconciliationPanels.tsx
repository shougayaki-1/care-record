'use client';

import { useRef, useState } from 'react';
import { AppButton, AppTextField, PageSection, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { formatVisitDutyClock as clock } from './visitDutyContract';
import type { VisitComparison, VisitCorrection } from './visitReconciliation';

const states = {
  unlinked: '請求根拠の登録なし', pending: '要確認・請求根拠不足', conflict: '矛盾・提供時間を超えています',
  stale: '提供記録が変更されました。請求根拠を再確認してください', excluded: '確認済み請求対象外', matched: '整合',
};
const changes = { extension: '提供時間の延長', error: '提供終了時刻の記録誤り', other: 'その他・担当者へ確認' };
const pad = (n: number) => String(n).padStart(2, '0');
function duration(s: number) {
  return Math.floor(s / 60) + '分' + (s % 60 ? (s % 60) + '秒' : '');
}
function edit(s: number | null) {
  return s === null ? '' : Math.floor(s / 60) + (s % 60 ? ':' + pad(s % 60) : '');
}
export function parseClaimTime(text: string) {
  const match = /^(\d{1,4})(?::([0-5]\d))?$/u.exec(text.trim());
  if (!match) return null;
  const seconds = Number(match[1]) * 60 + Number(match[2] ?? 0);
  return seconds <= 86400 ? seconds : null;
}
function useReceipt() {
  const [state, setState] = useState('');
  const locked = useRef(false);
  async function send(action: () => Promise<boolean>, message: string) {
    if (locked.current) return;
    locked.current = true;
    setState('処理中です。');
    const result = await action().catch(() => false);
    setState(result ? message : '反映を確認できません。対象日を開き直して最新の状態を確認してください。');
  }
  return { state, send };
}
export function VisitCorrectionPanel({ view, submit }: {
  view: VisitCorrection; submit?: () => Promise<boolean>;
}) {
  const { state, send } = useReceipt();
  if (!submit) return <Alert severity="info">延長理由を担当者が確認中です。{changes[view.reason]}　
    {clock(view.endSecond)} → {clock(view.proposedEnd)}。提供記録は変更されていません。</Alert>;
  return <PageSection component="section"><Stack spacing={1}>
    <Typography component="h2" variant="h6">差し戻された提供記録の訂正案</Typography>
    <Typography>{changes[view.reason]}　{clock(view.startSecond)}〜{clock(view.endSecond)} → {clock(view.proposedEnd)} 終了</Typography>
    {state ? <Typography role="status">{state}</Typography> : <>
      <Typography>終了時刻だけを変更して再提出します。承認後、この勤務日を開いて申告を確認してください。</Typography>
      <AppButton onClick={() => void send(submit, '提供記録を訂正して提出しました。提供の承認後に再照合します。')}>訂正案で提供記録を再提出</AppButton>
    </>}
  </Stack></PageSection>;
}

export function VisitComparisonPanel({ view: v, save, day }: {
  view: VisitComparison; save: (x: unknown) => Promise<boolean>; day: string;
}) {
  const { state, send } = useReceipt();
  const [billed, setBilled] = useState(edit(v.billed));
  const [burden, setBurden] = useState(edit(v.burden || null));
  const [reason, setReason] = useState(v.reason ?? '');
  const b = parseClaimTime(billed), e = parseClaimTime(burden || '0');
  const valid = b !== null && e !== null && (!e || (!!reason.trim() && reason.length <= 240));
  const held = ['pending', 'stale', 'conflict'].includes(v.state);
  return <SectionCard><Stack spacing={1.5}>
    <Typography component="h3" variant="subtitle1">{v.worker}　{clock(v.startSecond)}〜{clock(v.endSecond)}</Typography>
    {held ? <Alert severity="warning">{states[v.state]}。この日の正式確定を保留します。</Alert> :
      <Typography>{states[v.state]}</Typography>}
    <Typography>提供 {duration(v.endSecond - v.startSecond)}
      {v.billed !== null && <>　承認済み請求 {duration(v.billed)}</>}
      {!!v.burden && <>　確認済み事業所負担 {duration(v.burden)}（{v.reason}）</>}
    </Typography>
    {v.work !== null && <Typography>当日の確認済み実働 {duration(v.work)}
      {!!v.extra && <>（うち提供外の付随業務等 {duration(v.extra)}）</>}
    </Typography>}
    {state ? <>
      <Typography role="status">{state}</Typography>
      <AppButton href={'/app/attendance-v2/admin/visit-duty?date=' + day} variant="outlined">照合結果を再読み込み</AppButton>
    </> : <>
      {v.change && v.proposedEnd && <Alert severity="warning">
        {changes[v.change]}　終了 {clock(v.endSecond)} → {clock(v.proposedEnd)}
        {v.change === 'other' ? '。未確定の申告として下の確認事項から差し戻してください。' : <>
          <Typography>提供記録を差し戻すと、本人がこの案で再提出できます。再提出後は提供記録一覧から承認します。</Typography>
          <AppButton variant="outlined" onClick={() => void send(() => save({ action: 'return' }),
            '提供記録を差し戻しました。本人が勤務申告画面から訂正案を提出できます。')}>訂正案を確認し提供記録を差し戻す</AppButton>
        </>}
      </Alert>}
      <Box component="details">
        <Typography component="summary" sx={{ cursor: 'pointer' }}>承認済みの請求根拠を{v.billed === null ? '登録' : '訂正'}</Typography>
        <Stack spacing={1.5} sx={{ mt: 2 }}>
          <Typography variant="body2">承認済みの量を分単位で入力します。秒を含む場合は「60:30」のように入力してください。請求の送信や実働の短縮は行いません。</Typography>
          <AppTextField label="承認済み請求時間（分）" required value={billed} onChange={ev => setBilled(ev.target.value)} error={!!billed && b === null} />
          <AppTextField label="確認済み事業所負担（分）" value={burden} onChange={ev => setBurden(ev.target.value)} error={e === null} helperText="負担が未確認の場合は空欄にします。" />
          {!!e && <AppTextField label="事業所負担の理由" required value={reason} onChange={ev => setReason(ev.target.value)} helperText="個人名・利用者情報を含めず240字以内" />}
          <AppButton disabled={!valid} onClick={() => void send(() => save({ action: 'claim', billed: b, burden: e, reason: e ? reason : null }),
            '請求根拠を保存しました。')}>承認済みの根拠を保存</AppButton>
          {(v.state === 'unlinked' || v.state === 'stale') && <AppButton variant="outlined" onClick={() =>
            void send(() => save({ action: 'pending' }), '請求確認待ちとして正式確定を保留しました。')}>請求の確認待ちとして保留</AppButton>}
        </Stack>
      </Box>
    </>}
  </Stack></SectionCard>;
}
