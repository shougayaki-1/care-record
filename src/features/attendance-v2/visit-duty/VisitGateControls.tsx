'use client';

import { useRef, useState } from 'react';
import { AppButton, AppTextField, PageSection } from '@/components/ui';
import { Alert, MenuItem, Stack, Typography } from '@/components/ui/mui';
import { formatVisitDutyClock, visitDutyCategoryLabels, type VisitDutyDeclaration } from './visitDutyContract';
import type { GateCard } from './visitGate';

const choices = {
  standard: '標準', pending: '申告可・確定保留', restrict: '申告を制限',
  exception: '今回の申告だけ許可', resolved: '照合済み・制限解除',
};

function Draft({ value }: { value: VisitDutyDeclaration }) {
  return <Stack spacing={1}>
    {value.kind === 'no-work' && <Typography>勤務なし</Typography>}
    {value.intervals.map((r, i) => <Typography key={i}>
      {visitDutyCategoryLabels[r.category]}　{formatVisitDutyClock(r.startSecond)} 〜 {formatVisitDutyClock(r.endSecond)}
    </Typography>)}
    <Typography>{value.complete ? '全区間確認あり' : '未確認の区間あり'}</Typography>
  </Stack>;
}

function GateAction({ action, label, success, disabled = false }: {
  action: () => Promise<boolean>; label: string; success: string; disabled?: boolean;
}) {
  const [state, set] = useState<'ready' | 'sending' | 'done' | 'held'>('ready');
  const locked = useRef(false);
  async function save() {
    if (disabled || locked.current) return;
    locked.current = true;
    set('sending');
    try { set(await action() ? 'done' : 'held'); }
    catch { set('held'); }
  }
  if (state === 'held') return <Alert severity="warning">反映を確認できません。勤務日を開き直して状態を確認してください。</Alert>;
  if (state === 'done') return <Alert severity="success">{success}</Alert>;
  return <AppButton disabled={disabled || state !== 'ready'} onClick={save}>{label}</AppButton>;
}

export function PermittedVisit({ draft, apply }: { draft: VisitDutyDeclaration; apply: () => Promise<boolean> }) {
  return <PageSection component="section"><Stack spacing={2}>
    <Typography variant="h6" component="h2">例外として提出できる申告</Typography>
    <Draft value={draft} />
    <Typography>提出後も照合が終わるまで勤務は確定しません。</Typography>
    <GateAction action={apply} label="この内容で申告を提出" success="申告を提出しました。照合と独立確認が必要です。" />
  </Stack></PageSection>;
}

export function VisitGateReview({ view, save }: { view: GateCard; save: (input: unknown) => Promise<boolean> }) {
  const [action, change] = useState('');
  const [reason, edit] = useState('');
  return <PageSection component="section"><Stack spacing={2}>
    <Typography variant="h6" component="h2">{view.worker} さんの申告条件</Typography>
    <Typography>現在の設定　{choices[view.state]}</Typography>
    <Typography>提供記録の提出は制限されません。例外の許可後も勤務確定は保留します。</Typography>
    {view.draft && <Draft value={view.draft} />}
    <AppTextField select label="申告の扱い" value={action} onChange={e => change(e.target.value)}>
      {Object.entries(choices).filter(([k]) => k !== 'standard' && k !== view.state
        && (k !== 'exception' || view.canExcept) && (k !== 'resolved' || view.canResolve))
        .map(([k, text]) => <MenuItem key={k} value={k}>{text}</MenuItem>)}
    </AppTextField>
    <AppTextField label="判断の理由" required value={reason} onChange={e => edit(e.target.value)}
      helperText="個人名や利用者情報を含めず240字以内で記入します。" />
    <GateAction action={() => save({ action, reason })} label="申告条件を保存"
      disabled={!action || !reason.trim() || reason.length > 240} success="申告条件を保存しました。対象日を開き直して確認してください。" />
  </Stack></PageSection>;
}
