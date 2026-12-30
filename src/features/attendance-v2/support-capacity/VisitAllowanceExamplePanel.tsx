'use client';

import { useId, useState } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { RadioGroupField } from '@/components/ui/SelectionFields';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { allowanceExamples, projectVisitAllowanceExample, type AllowanceExampleId } from './visitAllowanceExamples';

const stateLabel = {
  aligned: '整合', ancillary_work: '付随業務あり', confirmed_non_billable: '請求外の根拠を確認済み',
  review_needed: '根拠の再確認が必要', conflict: '資料間で矛盾',
} as const;

function time(seconds: number | null) {
  if (seconds === null) return '未確認';
  const absolute = Math.abs(seconds);
  return (seconds < 0 ? '−' : '') + Math.floor(absolute / 60) + '分' + (absolute % 60 ? absolute % 60 + '秒' : '');
}

function Measures({ title, rows }: { title: string; rows: readonly (readonly [string, number | null])[] }) {
  return <Stack spacing={0.5}>
    <Typography component="h4" variant="subtitle2">{title}</Typography>
    <Box component="dl" sx={{ m: 0 }}>
      {rows.map(([label, value]) => (
        <Stack component="div" key={label} direction="row" spacing={2} justifyContent="space-between" sx={{ py: 0.25 }}>
          <Typography component="dt" variant="body2">{label}</Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: 'tabular-nums' }}>{time(value)}</Typography>
        </Stack>
      ))}
    </Box>
  </Stack>;
}

function Examples() {
  const [selected, setSelected] = useState<AllowanceExampleId>('confirmed');
  const { record, capacity, allowanceSeconds } = projectVisitAllowanceExample(selected);
  const forecast = capacity.forecast.state === 'known' ? capacity.forecast.value : null;
  const posted = capacity.posted.state === 'known' ? capacity.posted.value : null;
  return <Stack spacing={1.5}>
    <Typography component="h3" variant="subtitle1">4月の架空例：1人の利用者</Typography>
    <Typography variant="body2">表示中の職員・事業所の実績ではありません。</Typography>
    <RadioGroupField label="比較する架空例" options={allowanceExamples} value={selected} row={false}
      getOptionLabel={o => o.label} getOptionValue={o => o.value}
      onChange={value => { const match = allowanceExamples.find(o => o.value === value); if (match) setSelected(match.value); }} />
    <Typography role="status" variant="body2">{allowanceExamples.find(o => o.value === selected)?.label}：{stateLabel[record.classification]}。
      {selected === 'changed' ? '訂正前の負担理由は引き継ぎません。' :
        !forecast ? '必要な資料が未確認のため、月末予測は表示しません。' :
        forecast.excessSeconds > 0 ? '月末には枠を' + time(forecast.excessSeconds) + '超過する見込みです。' :
        'この例では月末の超過はありません。'}</Typography>
    <Measures title="この訪問" rows={[
      ['提供実績', record.providedSeconds], ['記録などの付随業務', record.ancillarySeconds], ['実働', record.confirmedWorkSeconds],
      ['承認された請求時間', record.confirmedBillableSeconds], ['提供と請求の時間差', record.discrepancySeconds],
      ['確認済みの事業所負担', record.confirmedOfficeBurdenSeconds],
    ]} />
    <Measures title="4月の支給枠" rows={[
      ['支給枠', allowanceSeconds], ['計上済みの消費', posted?.debitSeconds ?? null], ['現在の残枠', posted?.remainingSeconds ?? null],
      ['残りの予定による消費見込み', forecast?.estimatedAdditionalSeconds ?? null],
      ['月末の残枠見込み', forecast?.remainingSeconds ?? null], ['月末の超過見込み', forecast?.excessSeconds ?? null],
    ]} />
    <Typography variant="body2" color="text.secondary">枠を超えても実働は短縮しません。時間差だけで請求可否や負担理由は決まりません。</Typography>
  </Stack>;
}

export function VisitAllowanceExamplePanel() {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  return <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
    <AppButton type="button" variant="text" intent="secondary" aria-expanded={open} aria-controls={contentId}
      onClick={() => setOpen(!open)} sx={{ minHeight: 44 }}>
      {open ? '架空例を閉じる' : '支給枠と請求の違いを架空例で見る'}
    </AppButton>
    <Box id={contentId} hidden={!open} sx={{ width: '100%' }}>{open && <Examples />}</Box>
  </Stack>;
}
