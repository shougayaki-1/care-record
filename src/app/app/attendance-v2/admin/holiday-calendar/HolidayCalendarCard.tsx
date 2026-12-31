'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { AppButton, AppTextField, SectionCard, SelectField } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import {
  calendarFlags, calendarInput, confirmedStatutory, rangeDays,
  type CalendarAdjustment, type CalendarDay, type CalendarHead, type CalendarRange,
} from '@/features/attendance-v2/holidays/holidayCalendarContract';
import type { HolidayCalendarCardView, HolidayCalendarOutcome } from './holidayCalendarWorkbench';
import { HolidayPeriodCheck } from './HolidayPeriodCheck';

type Action = (prior: HolidayCalendarOutcome, form: FormData) => Promise<HolidayCalendarOutcome>;
type PickFlag = 'yes'|'no'|'';
type DraftDay = Omit<CalendarDay, 'basis' | typeof calendarFlags[number]> & {
  basis: CalendarDay['basis'] | '';
} & Record<typeof calendarFlags[number], PickFlag>;
const labels = {
  statutoryHoliday: '法定休日（調整前）', scheduledHoliday: '所定休日',
  publicHoliday: '祝日', officeHoliday: '事業所休日', specialPremiumDay: '特別割増日',
} as const;
const flags = [{ value: '', label: '未確認' }, { value: 'yes', label: '該当' }, { value: 'no', label: '非該当' }] as const;
const basisOptions = [
  { value: '', label: '未確認' }, { value: 'fixed_weekday', label: '固定曜日の規程' },
  { value: 'shift_designation', label: '勤務表による指定の確認' }, { value: 'rule_designation', label: '適用規則に基づく明示指定' },
] as const;
const dateFormat = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo' });
const blank = (day: string): DraftDay => ({
  day, basis: '', evidenceRef: '', statutoryHoliday: '', scheduledHoliday: '', publicHoliday: '', officeHoliday: '', specialPremiumDay: '',
});
function draftFrom(day: string, heads: CalendarHead[]): DraftDay {
  const h = heads.find(x => x.day === day)?.row;
  if (!h) return blank(day);
  return { day, basis: h.basis, evidenceRef: h.evidenceRef,
    statutoryHoliday: h.statutoryHoliday ? 'yes' : 'no', scheduledHoliday: h.scheduledHoliday ? 'yes' : 'no',
    publicHoliday: h.publicHoliday ? 'yes' : 'no', officeHoliday: h.officeHoliday ? 'yes' : 'no',
    specialPremiumDay: h.specialPremiumDay ? 'yes' : 'no' };
}
function initialAdjustments(heads: CalendarHead[]) {
  const pair = new Map<string, CalendarAdjustment>();
  for (const h of heads) if (h.adjustment && 'originalDay' in h.adjustment) {
    const { kind, originalDay, replacementDay, evidenceRef } = h.adjustment;
    pair.set(originalDay+'|'+replacementDay, { kind, originalDay, replacementDay, evidenceRef });
  }
  return [...pair.values()];
}
function summarize(row: Pick<CalendarDay, 'statutoryHoliday'|'scheduledHoliday'|'publicHoliday'|'officeHoliday'|'specialPremiumDay'>) {
  return [row.statutoryHoliday && '法定休日', row.scheduledHoliday && '所定休日', row.publicHoliday && '祝日',
    row.officeHoliday && '事業所休日', row.specialPremiumDay && '特別割増日'].filter(Boolean).join(' / ') || 'すべて非該当';
}
function HeadRow({ h }: Readonly<{ h: CalendarHead }>) {
  return <Typography variant="body2">{h.day}：{h.row
    ? summarize({ ...h.row, statutoryHoliday: confirmedStatutory(h.row, h.adjustment) })
    : '未確定（非法定休日とはみなしません）'}
    {h.version !== null && <> ／版 {h.version}</>}
    {h.confirmedAt && <> ／確定 <time dateTime={h.confirmedAt}>{dateFormat.format(new Date(h.confirmedAt))}</time></>}
    {h.adjustment && <> ／{h.adjustment.kind === 'predesignated_substitute' ? '事前振替' : '事後代休'}（{h.adjustment.role === 'original' ? '原日' : '変更先'}）</>}
  </Typography>;
}

export function HolidayCalendarCard({ view, range, action, readback }: Readonly<{
  view: HolidayCalendarCardView; range: CalendarRange; action?: Action; readback: string;
}>) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<DraftDay[]>(() => rangeDays(range).map(d => draftFrom(d, view.current)));
  const [bulk, setBulk] = useState<DraftDay>(blank(''));
  const [adjustments, setAdjustments] = useState<CalendarAdjustment[]>(() => initialAdjustments(view.current));
  const [reason, setReason] = useState('');
  const resultRef = useRef<HTMLDivElement>(null);
  const [outcome, dispatch, pending] = useActionState<HolidayCalendarOutcome, FormData>(async (prior, form) => {
    if (prior !== 'idle') return prior;
    if (!action) return 'held';
    try {
      return await action(prior, form);
    } catch {
      // A lost Server Action reply does not prove that the operation failed.
      return 'unknown';
    }
  }, 'idle');
  useEffect(() => {
    if (outcome !== 'idle' && !pending) resultRef.current?.focus();
  }, [outcome, pending]);
  const input = {
    range, reason, adjustments,
    days: rows.map(r => ({ ...r, ...Object.fromEntries(calendarFlags.map(k => [k, r[k] === '' ? null : r[k] === 'yes'])) })),
  };
  const validation = calendarInput.safeParse(input);
  const needsSchedule = rows.some(r => r.basis === 'shift_designation');
  const scheduleHeld = needsSchedule && view.scheduleStatus !== 'current';
  const proposal = view.action === 'propose';
  const copy: Record<Exclude<HolidayCalendarOutcome, 'idle'>, string> = {
    proposed: '候補を登録しました。別の担当者の独立確定まで正式な休日暦は変わりません。',
    confirmed: 'この個人暦を確定しました。旧版は保持されています。実働・給与は更新していません。',
    invalid: '全日の区分、根拠、調整の対応、理由を確認してください。',
    held: '保留です。規則の版、担当範囲、根拠または現在の暦を確認してください。',
    unknown: '操作結果を確認できません。再送せず、現在の暦・候補を読み直してください。',
  };
  if (outcome !== 'idle') {
    const success = outcome === 'proposed' || outcome === 'confirmed';
    return <SectionCard><Stack spacing={2}>
      <Alert ref={resultRef} tabIndex={-1} severity={success ? 'success' : 'warning'} role={success ? 'status' : 'alert'}>
        {copy[outcome]}
      </Alert>
      <Typography variant="body2">読み直すと、このページで編集中のほかの職員の入力も失われます。</Typography>
      <AppButton href={readback} variant="outlined">現在の暦を読み直す</AppButton>
    </Stack></SectionCard>;
  }
  const updateRow = (n: number, patch: Partial<DraftDay>) => setRows(old => old.map((r, i) => i === n ? { ...r, ...patch } : r));
  const updateAdjustment = (n: number, patch: Partial<CalendarAdjustment>) => setAdjustments(old => old.map((r, i) => i === n ? { ...r, ...patch } : r));
  return <SectionCard><Stack spacing={2}>
    <Typography component="h2" variant="subtitle1">{view.workerLabel} / {view.officeLabel}</Typography>
    {view.ruleStatus === 'held'
      ? <Alert severity="warning" role="status">適用する確認済み勤務規則が揃っていないため、暦の確定は保留です。</Alert>
      : <Typography variant="body2">適用規則 版 {view.ruleVersion}</Typography>}
    <Typography component="h3" variant="subtitle2">最新の人間確定版（履歴）</Typography>
    {view.calendarStatus === 'held'
      ? <Alert severity="info">全日・適用規則・調整の現行版照合が揃っていません。表示中の確定履歴から現在の法定判定や給与を確定できません。</Alert>
      : <Typography variant="body2">対象期間の休日暦と適用規則の現行版を照合済みです。勤怠・給与の確定ではありません。</Typography>}
    <Stack spacing={0.5}>{view.current.map(h => <HeadRow key={h.day} h={h} />)}</Stack>
    {view.current.some(h => h.adjustment && !('originalDay' in h.adjustment)) && <Alert severity="info">確定済み調整はこの期間の一部だけを含みます。両日を含む権限内の期間でないと変更できません。</Alert>}
    {view.scheduleStatus === 'held' && <Typography variant="body2">勤務表による指定は、対象期間の独立確定済み勤務表版が揃うまで保留です。固定曜日・規則による明示指定とは別です。</Typography>}
    {view.action === 'confirm' && <>
      <Alert severity="info">独立確認待ちの候補。次の区分は調整前の明示入力です。</Alert>
      <Typography variant="body2">理由：{view.reason}</Typography>
      {view.proposedAt && <Typography variant="body2">登録日時：{dateFormat.format(new Date(view.proposedAt))}</Typography>}
      {view.days?.map(row => <Typography key={row.day} variant="body2">{row.day}：{summarize(row)} ／根拠 {row.evidenceRef} ／{basisOptions.find(b => b.value === row.basis)?.label}</Typography>)}
      {view.approvedSchedulePins?.map(p => <Typography key={p.day} variant="body2">{p.day}：承認時に照合する確定勤務表版 {p.version}</Typography>)}
      {view.adjustments?.map(adj => <Typography key={adj.originalDay} variant="body2">{adj.kind === 'predesignated_substitute' ? '事前振替（法定休日の移動）' : '事後代休（原日の法定休日は維持）'}：{adj.originalDay} → {adj.replacementDay} ／{adj.evidenceRef}</Typography>)}
      {!view.canReauthenticateWithPassword && <Alert severity="warning">独立確定にはパスワードによる本人確認が必要です。</Alert>}
    </>}
    <HolidayPeriodCheck current={view.current} scheduleCurrent={view.scheduleStatus === 'current'}
      proposed={view.action === 'confirm'
        ? { range, days: view.days, adjustments: view.adjustments, reason: view.reason }
        : proposal && open ? input : undefined} />
    {action && !open && <AppButton onClick={() => setOpen(true)}>{proposal ? '個人暦の候補を作成' : '独立確定の確認を開く'}</AppButton>}
    {action && open && <Stack component="form" action={dispatch} spacing={2} aria-label={proposal ? '個人暦の候補' : '個人暦の独立確定'}>
      <input type="hidden" name="intent" value={proposal ? 'propose' : 'confirm'} />
      {proposal ? <>
        <Alert severity="info">シフト、土日、祝日から法定休日を推定しません。未確認の区分がある候補は登録できません。全日分の根拠を個別確認してください。</Alert>
        <Typography component="h3" variant="subtitle2">一括入力（明示的に指定）</Typography>
        <Typography variant="body2">確認済みの共通区分・根拠だけを全日に適用し、個別の休日を修正できます。新しい値で上書きするのは候補のみです。</Typography>
        <SelectField<DraftDay['basis']> label="共通根拠区分" value={bulk.basis} options={basisOptions}
          onChange={basis => setBulk(v => ({ ...v, basis }))} disabled={pending} />
        <AppTextField label="共通根拠参照" value={bulk.evidenceRef} onChange={e => setBulk(v => ({ ...v, evidenceRef: e.target.value }))}
          slotProps={{ htmlInput: { maxLength: 120 } }} disabled={pending} />
        {calendarFlags.map(k => <SelectField<PickFlag> key={k} label={'共通 '+labels[k]} value={bulk[k]} options={flags}
          onChange={v => setBulk(r => ({ ...r, [k]: v }))} disabled={pending} />)}
        <AppButton type="button" variant="outlined" disabled={pending || !bulk.basis || !bulk.evidenceRef.trim()
          || calendarFlags.some(k => bulk[k] === '')}
          onClick={() => setRows(old => old.map(r => ({ ...bulk, day: r.day })))}>入力した共通区分をすべての日に反映</AppButton>
        <Typography component="h3" variant="subtitle2">日ごとの区分と根拠</Typography>
        {rows.map((r, i) => <Stack key={r.day} spacing={1} sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
          <Typography component="h4" variant="subtitle2">{r.day}</Typography>
          {view.scheduleVersions.find(v => v.day === r.day) && <Typography variant="body2">照合済み確定勤務表版 {view.scheduleVersions.find(v => v.day === r.day)?.version}</Typography>}
          <SelectField<DraftDay['basis']> label={r.day+' 根拠区分'} value={r.basis} options={basisOptions}
            onChange={basis => updateRow(i, { basis })} disabled={pending} />
          <AppTextField label={r.day+' 根拠参照'} value={r.evidenceRef} onChange={e => updateRow(i, { evidenceRef: e.target.value })}
            slotProps={{ htmlInput: { maxLength: 120 } }} disabled={pending} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            {calendarFlags.map(k => <SelectField<PickFlag> key={k} label={r.day+' '+labels[k]} value={r[k]} options={flags}
              onChange={v => updateRow(i, { [k]: v })} disabled={pending}/>)}
          </Stack>
        </Stack>)}
        <Typography component="h3" variant="subtitle2">事前振替・事後代休（任意）</Typography>
        <Typography variant="body2">両日を同じ対象期間に含めてください。事前振替は独立確定が両日の開始前に必要です。事後代休は原日の承認済み実働と終了を別途照合します。</Typography>
        {adjustments.map((adj, i) => <Stack key={i} spacing={1}>
          <SelectField<CalendarAdjustment['kind']> label="調整種別" value={adj.kind}
            options={[{ value: 'predesignated_substitute', label: '事前振替' }, { value: 'retroactive_rest', label: '事後代休' }]}
            onChange={kind => updateAdjustment(i, { kind })} disabled={pending} />
          <AppTextField type="date" label="原日" value={adj.originalDay} onChange={e => updateAdjustment(i, { originalDay: e.target.value })}
            slotProps={{ inputLabel: { shrink: true } }} disabled={pending} />
          <AppTextField type="date" label="振替・代休日" value={adj.replacementDay} onChange={e => updateAdjustment(i, { replacementDay: e.target.value })}
            slotProps={{ inputLabel: { shrink: true } }} disabled={pending} />
          <AppTextField label="調整根拠参照" value={adj.evidenceRef} onChange={e => updateAdjustment(i, { evidenceRef: e.target.value })}
            slotProps={{ htmlInput: { maxLength: 120 } }} disabled={pending} />
          <AppButton type="button" variant="text" disabled={pending} onClick={() => setAdjustments(old => old.filter((_, n) => n !== i))}>この調整候補を除く</AppButton>
        </Stack>)}
        <AppButton type="button" variant="outlined" disabled={pending || adjustments.length >= Math.floor(rows.length / 2)}
          onClick={() => setAdjustments(a => [...a, { kind: 'predesignated_substitute', originalDay: '', replacementDay: '', evidenceRef: '' }])}>振替・代休候補を追加</AppButton>
        <AppTextField label="提案・訂正理由" value={reason} multiline minRows={2} onChange={e => setReason(e.target.value)}
          required slotProps={{ htmlInput: { maxLength: 500 } }} disabled={pending} />
        <input type="hidden" name="payload" value={JSON.stringify(input)} />
                  {scheduleHeld && <Alert severity="info">勤務表指定の根拠版を確認できないため、この候補は登録できません。</Alert>}
          {!validation.success && <Typography variant="body2">未確認の区分、根拠、調整の対応または理由が残っています。</Typography>}
      </> : <>
        <Typography variant="body2">表示された候補と根拠を別の担当者として確認した場合のみ、独立確定します。実働・給与を変更しません。</Typography>
        <AppTextField name="password" type="password" label="現在のパスワード" autoComplete="current-password" required disabled={pending}
          slotProps={{ htmlInput: { maxLength: 1024 } }} />
      </>}
      <Stack spacing={0.5} sx={{ overflowWrap: 'anywhere' }}>
        <Typography variant="subtitle2">{proposal ? '提案する対象' : '独立確定する対象'}：{view.workerLabel} / {view.officeLabel}</Typography>
        <Typography variant="body2">対象日（日本時間）：{range.from} ～ {rows.at(-1)?.day}（{rows.length}日間）</Typography>
        {!proposal && view.expiresAt && <Typography variant="body2">
          確認期限（日本時間）：<time dateTime={view.expiresAt}>{dateFormat.format(new Date(view.expiresAt))}</time>
        </Typography>}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <AppButton type="submit" disabled={pending || (proposal && (!validation.success || scheduleHeld))}>{pending ? '確認中' : proposal ? '全日の候補を提案' : 'この個人暦を独立確定'}</AppButton>
        <AppButton type="button" variant="outlined" disabled={pending} onClick={() => setOpen(false)}>やめる</AppButton>
      </Stack>
    </Stack>}
  </Stack></SectionCard>;
}
