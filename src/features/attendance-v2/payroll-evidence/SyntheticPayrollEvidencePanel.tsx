'use client';

import { useId, useState } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { SectionCard } from '@/components/ui/Layout';
import { Box, Stack, Typography } from '@/components/ui/mui';
import {
  displayYen, expenseExample, formats, previewRevisionFields, readExtraExample, readRevision, readX10Example,
  revisions, type Format, type Revision,
} from './syntheticPayrollEvidence';

const views = [
  { key: 'wages', label: '給与明細' },
  { key: 'extras', label: '手当と経費' },
  { key: 'versions', label: '訂正前後とCSV' },
] as const;
type View = typeof views[number]['key'];
const yen = new Intl.NumberFormat('ja-JP');
const delta = (n: number | null, suffix: string) =>
  n === null ? '未確認' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${yen.format(Math.abs(n))}${suffix}`;

function X10Breakdown() {
  const sample = readX10Example();
  if (!sample) return <Typography role="status">固定例の明細は表示できません。</Typography>;
  return <Stack spacing={1.25}>
    <Typography component="h3" variant="subtitle1">控除前の給与候補：{sample.total}</Typography>
    <Typography variant="body2" color="text.secondary">架空版 {sample.snapshot}。項目を開くと、金額の根拠を確認できます。</Typography>
    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {sample.lines.map(line => <Box component="li" key={line.id} sx={{ borderTop: 1, borderColor: 'divider' }}>
        <Box component="details">
          <Box component="summary" sx={{ cursor: 'pointer', minHeight: 44, py: 1.25, overflowWrap: 'anywhere' }}>
            {line.label}：{line.amount}
          </Box>
          <Typography variant="body2" sx={{ pb: 1 }}><strong>{line.origin}</strong> ／ {line.basis}<br />
            架空の根拠：{line.evidence}
          </Typography>
        </Box>
      </Box>)}
    </Box>
  </Stack>;
}

function ExtraBreakdown() {
  const sample = readExtraExample();
  if (!sample) return <Typography role="status">固定例の手当は表示できません。</Typography>;
  return <Stack spacing={1.5}>
    <Typography component="h3" variant="subtitle1">独自手当の候補：{displayYen(sample.total)}</Typography>
    <Box component="ul" sx={{ pl: 2.5, m: 0 }}>
      {sample.rows.map(row => <li key={row.label}>{row.label} {displayYen(row.amount)}：{row.included ? '採用' : '対象外'}（{row.rule}）</li>)}
    </Box>
    <Typography component="h3" variant="subtitle1">別の架空例：経費 {displayYen(expenseExample.total)}</Typography>
    <Box component="ul" sx={{ pl: 2.5, m: 0 }}>
      {expenseExample.lines.map(line => <li key={line.label}>{line.label} {displayYen(line.amount)}（{line.basis}）</li>)}
    </Box>
    <Typography variant="body2" color="text.secondary">経費は給与や手当へ足しません。法定割増の要件はこの表示では判定しません。</Typography>
  </Stack>;
}

const choices = { display: 'flex', flexWrap: 'wrap', gap: 1 } as const;

function RevisionBreakdown() {
  const [version, setVersion] = useState<Revision>('G2');
  const [format, setFormat] = useState<Format>('seconds');
  const { current, before, yenChange, secondsChange } = readRevision(version);
  const shape = previewRevisionFields(version, format);
  return <Stack spacing={1.5}>
    <Typography component="h3" variant="subtitle1">同じ対象期間の架空訂正履歴</Typography>
    <Box role="group" aria-label="比較する版" sx={choices}>
      {(['G0', 'G1', 'G2'] as const).map(key =>
        <AppButton key={key} type="button" intent="secondary" variant={version === key ? 'contained' : 'outlined'}
          aria-pressed={version === key} onClick={() => setVersion(key)} sx={{ minHeight: 44 }}>{revisions[key].label}</AppButton>)}
    </Box>
    <Stack role="status" aria-label="選択した版の差分" spacing={0.5}>
      <Typography><strong>{current.label}：候補額 {displayYen(current.grossYen)}</strong></Typography>
      <Typography variant="body2">実働：{current.workedSeconds === null ? '未確認' : `${yen.format(current.workedSeconds)}秒`}</Typography>
      <Typography variant="body2">{before === null ? '初版のため比較する前版はありません。'
        : `${before.label}との差：${delta(yenChange, '円')} ／ 実働差：${delta(secondsChange, '秒')}`}</Typography>
    </Stack>
    <Typography component="h4" variant="subtitle2">同じ版のCSV列見本</Typography>
    <Box role="group" aria-label="列の並びと単位" sx={choices}>
      {(['seconds', 'hours'] as const).map(key => <AppButton type="button" key={key} intent="secondary"
        variant={format === key ? 'contained' : 'outlined'} aria-pressed={format === key}
        onClick={() => setFormat(key)} sx={{ minHeight: 44 }}>{formats[key]}</AppButton>)}
    </Box>
    <Box role="status" aria-label="列の見本" sx={{ overflowWrap: 'anywhere' }}>
      {shape.status === 'held' ? <Typography variant="body2">{shape.message}</Typography> : <>
        <Typography variant="body2" color="text.secondary">{shape.version} ／ 架空の列順と文字列（ファイルは生成しません）</Typography>
        <Box component="ol" sx={{ pl: 2.5, mt: 0.5, mb: 0 }}>
          {shape.fields.map(({ heading, value }) => <li key={heading}>{heading}：{value}</li>)}
        </Box>
      </>}
    </Box>
  </Stack>;
}

function ExampleBrowser() {
  const [view, setView] = useState<View>('wages');
  return <Stack spacing={2}>
    <Box role="group" aria-label="確認する架空例" sx={choices}>
      {views.map(item => <AppButton key={item.key} type="button" intent="secondary"
        variant={view === item.key ? 'contained' : 'outlined'} aria-pressed={view === item.key}
        onClick={() => setView(item.key)} sx={{ minHeight: 44 }}>{item.label}</AppButton>)}
    </Box>
    {view === 'wages' ? <X10Breakdown /> : view === 'extras' ? <ExtraBreakdown /> : <RevisionBreakdown />}
  </Stack>;
}

/** No props by design: these public-looking amounts are NEVER those of the chosen employee. */
export function SyntheticPayrollEvidencePanel() {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <SectionCard role="region" aria-label="架空の給与明細">
    <Stack spacing={1.5}>
      <Typography component="h2" variant="h6">架空の給与明細</Typography>
      <Typography variant="body2">選んだ職員・月とは別の固定例です。正式給与ではなく、保存・送信もしません。</Typography>
      <Box>
        <AppButton type="button" intent="secondary" variant="outlined" aria-expanded={open} aria-controls={id}
          onClick={() => setOpen(!open)} sx={{ minHeight: 44 }}>{open ? '架空例を閉じる' : '明細の架空例を見る'}</AppButton>
      </Box>
      <Box id={id} hidden={!open}>{open && <ExampleBrowser />}</Box>
    </Stack>
  </SectionCard>;
}
