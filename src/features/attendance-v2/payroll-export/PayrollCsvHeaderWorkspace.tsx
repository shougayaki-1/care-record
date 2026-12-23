'use client';

import { useId, useState, type ClipboardEvent, type DragEvent } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { AppTextField, SelectField } from '@/components/ui/Fields';
import { SectionCard } from '@/components/ui/Layout';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { inspectPayrollCsvHeader } from './inspectPayrollCsvHeader';
import { insertSyntheticCsvHeaderPaste, validateSyntheticCsvHeaderEntry, type HeaderEntryIssue } from './syntheticCsvHeaderEntry';

const timeOptions = [
  { value: '', label: '未指定' }, { value: 'seconds', label: '秒' },
  { value: 'minutes', label: '分' }, { value: 'hours', label: '時間' },
] as const;
const decimalOptions = [{ value: '', label: '未指定' }, ...Array.from({ length: 10 }, (_, n) => ({
  value: String(n), label: n === 0 ? '0桁（整数）' : `${n}桁`,
}))];
type TimeUnit = typeof timeOptions[number]['value'];
type Result = ReturnType<typeof inspectPayrollCsvHeader>;
const entryIssues: Record<HeaderEntryIssue, string> = {
  'multiple-lines': '複数行は取り込めません。明細を除き、見出し1行だけを貼り付けてください。',
  'too-large': '見出しが長すぎます。UTF-8換算で4,096バイト以下にしてください。',
  'invalid-text': '入力に読み取れない文字があります。該当する文字を確認してください。',
};
const heldMessages: Record<Extract<Result, { status: 'held' }>['reason'], string> = {
  invalid_header: '見出し1行を入力してください。',
  invalid_encoding: '入力の文字を確認できません。',
  too_large: entryIssues['too-large'],
  multiple_lines: entryIssues['multiple-lines'],
  malformed_csv: '見出し行の引用符・区切りを確認してください。',
  too_many_columns: '33列以上は検査できません。',
  unsafe_heading: '空欄、数式のような文字、または使えない文字を含む見出しがあります。',
  duplicate_heading: '同じ見出しの列があります。',
  duplicate_candidate: '同じ項目に対応する列が複数あります。',
};
const reviewMessages: Record<Extract<Result, { status: 'needs_review' }>['reason'], string> = {
  unmapped_column: '対応先が未割当の列があります。元の仕様を確認してください。',
  missing_column: '識別子・確定実働・総支給額の3項目が揃っていません。',
  missing_time_format: '時間の単位と小数桁を指定すると、固定例の精度を確認できます。',
  invalid_time_format: '時間の単位と小数桁を確認してください。',
};
const candidateLabels = { record_id: '識別子', worked_time: '確定実働', gross_yen: '総支給額（円）' } as const;

function HeaderCheckResult({ result }: { result: Result }) {
  if (result.status === 'held') return (
    <Alert severity="warning">
      {result.columnIndex !== undefined ? `列${result.columnIndex + 1}：` : null}{heldMessages[result.reason]}
    </Alert>
  );
  return (
    <Stack spacing={1} role="status" aria-label="見出しの確認結果">
      <Typography component="h3" variant="subtitle1">列の対応候補</Typography>
      {result.status === 'needs_review' ? <Typography variant="body2">要確認：{reviewMessages[result.reason]}</Typography> : null}
      <Box component="ol" sx={{ pl: 3, my: 0 }}>
        {result.proposals.map(({ index, candidate }) => (
          <Typography key={index} component="li" variant="body2">
            列{index + 1}：{candidate === null ? '未割当' : candidateLabels[candidate]}
          </Typography>
        ))}
      </Box>
      {result.status === 'synthetic_header_check' ? <>
        <Typography component="h3" variant="subtitle1">固定例での時間精度</Typography>
        <Box component="ul" sx={{ pl: 3, my: 0 }}>
          {result.examples.map(({ exampleSeconds, exact }) => (
            <Typography key={exampleSeconds} component="li" variant="body2">
              {exampleSeconds}秒：{exact ? '丸めずに表現可能' : '指定の桁では丸めが必要'}
            </Typography>
          ))}
        </Box>
      </> : null}
      <Typography variant="body2" color="text.secondary">見出しの候補と固定例の検査です。正式な出力や製品への取込可否は判定しません。</Typography>
    </Stack>
  );
}

function HeaderInspector() {
  const [header, setHeader] = useState('');
  const [unit, setUnit] = useState<TimeUnit>('');
  const [decimalPlaces, setDecimalPlaces] = useState('');
  const [issue, setIssue] = useState<HeaderEntryIssue | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const hintId = useId();

  function accept(entry: ReturnType<typeof validateSyntheticCsvHeaderEntry>) {
    setResult(null);
    if ('issue' in entry) {
      setIssue(entry.issue);
      return;
    }
    setIssue(null);
    setHeader(entry.text);
  }

  function paste(event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    event.preventDefault();
    const input = event.currentTarget;
    accept(insertSyntheticCsvHeaderPaste(header, input.selectionStart ?? header.length,
      input.selectionEnd ?? header.length, event.clipboardData.getData('text/plain')));
  }

  function check() {
    if (issue) return;
    const checked = validateSyntheticCsvHeaderEntry(header);
    if ('issue' in checked) {
      setIssue(checked.issue);
      setResult(null);
      return;
    }
    setResult(inspectPayrollCsvHeader(new TextEncoder().encode(checked.text),
      unit !== '' && decimalPlaces !== '' ? { unit, decimalPlaces: Number(decimalPlaces) } : undefined));
  }

  return (
    <Stack spacing={2} sx={{ '& .MuiInputLabel-root:not(.Mui-error)': { color: 'text.primary' } }}>
      <Typography id={hintId} variant="body2">
        合成の見出し1行だけを入力してください。明細・個人情報は貼らないでください。ファイルの読込、サーバーへの送信、保存は行いません。
      </Typography>
      <AppTextField label="CSVの見出し1行" multiline minRows={2} maxRows={4} value={header}
        onChange={event => accept(validateSyntheticCsvHeaderEntry(event.target.value))}
        error={!!issue} helperText="例：record_id,worked_time,gross_yen" autoComplete="off"
        slotProps={{ htmlInput: { onPaste: paste, onDrop: (event: DragEvent<HTMLInputElement | HTMLTextAreaElement>) => event.preventDefault(), spellCheck: false,
          autoCapitalize: 'none', autoCorrect: 'off', 'aria-describedby': hintId } }} />
      {issue ? <Alert severity="warning">{entryIssues[issue]}</Alert> : null}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <SelectField label="時間の単位" value={unit} options={timeOptions}
          onChange={value => { setUnit(value); setResult(null); }} />
        <SelectField label="時間の小数桁" value={decimalPlaces} options={decimalOptions}
          onChange={value => { setDecimalPlaces(value); setResult(null); }} />
      </Stack>
      <Box>
        <AppButton type="button" onClick={check} disabled={!header.length || !!issue} sx={{ minHeight: 44 }}>
          見出しを確認
        </AppButton>
      </Box>
      {result ? <HeaderCheckResult result={result} /> : null}
    </Stack>
  );
}

/** No selected identities, actual records, authorizations or action/transport
 * props. Closing this panel discards all typed text and results. */
export function PayrollCsvHeaderWorkspace() {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  return (
    <SectionCard role="region" aria-label="給与CSVの見出し事前確認">
      <Stack spacing={1.5}>
        <Typography component="h2" variant="h6">給与CSVの見出し事前確認</Typography>
        <Box>
          <AppButton type="button" variant="outlined" aria-expanded={expanded} aria-controls={panelId}
            onClick={() => setExpanded(open => !open)} sx={{ minHeight: 44 }}>
            {expanded ? '閉じて入力を消去' : '合成テンプレートを確認する'}
          </AppButton>
        </Box>
        <Box id={panelId} hidden={!expanded}>{expanded ? <HeaderInspector /> : null}</Box>
      </Stack>
    </SectionCard>
  );
}
