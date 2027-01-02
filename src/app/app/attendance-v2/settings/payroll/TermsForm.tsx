import { useState, type FormEvent, type ReactNode } from 'react';
import { AppButton, AppTextField, DateTimeField, SectionCard, SelectField } from '@/components/ui';
import { Alert, Box, Divider, Stack, Typography } from '@/components/ui/mui';
import type { KnownTerms, PayrollSettings, PayrollTerm, Policy, TermsInput } from '@/features/attendance/payroll/schema';
import { CopyMcpCoordinate } from '@/features/attendance/payroll/CopyMcpCoordinate';
import { shiftDay } from '@/features/attendance/payroll/presentation';
import { matchesHourlyRatePrefill, parseHourlyRatePrefillText, prefillReason, type HourlyRatePrefill } from '../../../../../../supabase/functions/_shared/payroll-term-prefill';

const cuts = [
  { value: '0', label: '月末' },
  ...Array.from({ length: 30 }, (_, i) => ({ value: String(i + 1), label: i + 1 + '日' })),
];
const pair = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 18rem), 1fr))', maxWidth: '44rem',
  columnGap: 2, rowGap: 'max(16px, 0.75rem)',
};
const premiumLabels = ['時間外', '月60時間超', '法定休日', '深夜'];
const floors = [2500, 5000, 3500, 2500];
const units = [
  { value: 'fixed', label: '期間ごと' }, { value: 'hour', label: '実働時間' },
  { value: 'day', label: '勤務日数（始業日）' }, { value: 'visit', label: '訪問件数' },
  { value: 'shift', label: '確認した回数' }, { value: 'km', label: '距離（km）' },
] as const;
type Item = Policy['items'][number];
type Props = {
  org: string; person: PayrollSettings['staff'][number]; term?: PayrollTerm; known?: KnownTerms; disabled: boolean; saving: boolean;
  save: (input: TermsInput) => Promise<void>;
  blockingReason?: string | null;
};

function Decimal({ name, label, initial, required, places = 18 }: {
  name: string; label: string; initial?: string | null; required?: boolean; places?: number;
}) {
  return <AppTextField label={label} name={name} defaultValue={initial ?? ''} required={required}
    slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: 'decimal', maxLength: 28,
      pattern: '(0|[1-9][0-9]{0,8})(\\.[0-9]{1,' + places + '})?',
      title: '半角数字で入力してください。小数点以下は' + places + '桁までです。' } }} />;
}

type ConditionSection = 'premium' | 'leave' | 'items' | 'partial' | 'rounding';

// Keep every existing input mounted so disclosure never removes submitted
// FormData or changes the saved policy. Required and invalid sections stay
// visible, including fields uncovered by the selected salary type.
function ConditionDisclosure({ section, label, summary, required, children }: {
  section: ConditionSection; label: string; summary: string; required?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(Boolean(required));
  return <Box component="details" data-condition={section} open={Boolean(required) || open}
    onToggle={event => {
      const details = event.currentTarget as HTMLDetailsElement;
      if (required && !details.open) { details.open = true; return; }
      setOpen(details.open);
    }}
    sx={{ borderBottom: 1, borderColor: 'divider' }}>
    <Box component="summary" aria-label={label} sx={{ minHeight: 48, py: 1.5, cursor: 'pointer', overflowWrap: 'anywhere' }}>
      <Typography component="span" fontWeight={500}>{label}</Typography>
      <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 2 }}>{summary}</Typography>
      {required && <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>内容を確認</Typography>}
    </Box>
    <Stack spacing={1.5} sx={{ pt: 1, pb: 2 }}>{children}</Stack>
  </Box>;
}

export function TermsForm({ org, person, term, known, disabled, saving, save, blockingReason }: Props) {
  const old = term?.policy;
  const cutDay = old?.closingDay ?? known?.closingDay;
  const end = term ? term.until : known?.until;
  const [source, setSource] = useState<Policy['source'] | ''>(old?.source ?? known?.source ?? '');
  const [unit, setUnit] = useState<Policy['unit'] | ''>(old?.unit ?? known?.unit ?? '');
  const [cut, setCut] = useState(cutDay == null ? '' : String(cutDay));
  const [short, setShort] = useState<Policy['shortMonth']>(old?.shortMonth ?? 'hold');
  const [partial, setPartial] = useState<Policy['partial']>(old?.partial ?? 'hold');
  const [rounding, setRounding] = useState<Policy['rounding']>(old?.rounding ?? 'none');
  const [leave, setLeave] = useState<Policy['leave']>(old?.leave ?? 'hold');
  const [items, setItems] = useState<Item[]>(old?.items ?? []);
  const [error, setError] = useState('');
  const [candidateText, setCandidateText] = useState('');
  const [prefill, setPrefill] = useState<{value: HourlyRatePrefill; nonce: number}>();
  const [candidateNotice, setCandidateNotice] = useState('');
  const [reasonDraft, setReasonDraft] = useState('');
  const [errorSection, setErrorSection] = useState<ConditionSection>();
  const [firstDay, setFirstDay] = useState(term?.from ?? known?.from ?? person.from ?? '');
  const [lastDay, setLastDay] = useState(end ? shiftDay(end, -1) : '');
  const [interimLast, setInterimLast] = useState('');
  const split = unit === 'split';
  const fixedPay = unit === 'month' || items.some(item => item.unit === 'fixed');
  // A focus refresh must not silently rebase an unsaved draft onto a
  // different successor. Each selected rate gets its own keyed form.
  const [next] = useState(() => term && person.terms.filter(t => t.active && t.contractId === term.contractId && t.from > term.from)
    .sort((a, b) => a.from.localeCompare(b.from))[0]);
  const latestDay = next && shiftDay(next.from, -1);
  const interim = term && next && firstDay > term.from;
  const [effectiveUntil] = useState(term?.effectiveUntil);
  const inGap = effectiveUntil && firstDay >= effectiveUntil;
  const splitEnd = interim && !inGap && effectiveUntil ? shiftDay(effectiveUntil, -1) : null;
  const firstTerm = term && !person.terms.some(t => t.active && t.contractId === term.contractId && t.from < term.from);
  const before = firstTerm && firstDay && firstDay < term.from ? shiftDay(term.from, -1) : null;
  const candidate = parseHourlyRatePrefillText(candidateText);
  const candidateMatches = (value: HourlyRatePrefill) => !!term && matchesHourlyRatePrefill(value, {
    organizationId: org, staffId: person.staffId, contractId: term.contractId, termId: term.id, active: term.active,
    unit: term.policy.unit, currentBase: term.policy.baseYen, from: term.from, effectiveUntil: term.effectiveUntil,
  });
  const canImport = !disabled && !saving && unit === 'hour' && old?.unit === 'hour' && !!term?.active;
  function clearCandidate() {
    if (prefill) {
      const source = prefillReason(prefill.value);
      setReasonDraft(text => text === source ? '' : text.endsWith('／' + source) ? text.slice(0, -source.length - 1) : text);
    }
    setPrefill(undefined);
    setCandidateNotice('');
  }
  function importCandidate() {
    if (!candidate || !canImport || !candidateMatches(candidate)) {
      setCandidateNotice('対象・適用日・現在の契約版または時給が一致しません。最新の条件と資料を確認してください。');
      return;
    }
    const sourceReason = prefillReason(candidate);
    const priorSource = prefill ? prefillReason(prefill.value) : '';
    const reason = reasonDraft.trim() === priorSource ? '' : priorSource && reasonDraft.trim().endsWith('／' + priorSource)
      ? reasonDraft.trim().slice(0, -priorSource.length - 1) : reasonDraft.trim();
    const combined = reason ? reason + '／' + sourceReason : sourceReason;
    if (combined.length > 300) { setCandidateNotice('変更理由と資料参照を300文字以内に整理してください。'); return; }
    setFirstDay(candidate.effective_on);
    setPrefill(current => ({ value: candidate, nonce: (current?.nonce ?? 0) + 1 }));
    setReasonDraft(combined);
    setCandidateNotice('候補を入力欄へ反映しました。適用日、時給、理由とその他の条件を確認してから保存してください。');
  }

  function updateItem(index: number, update: Partial<Item>) {
    setItems(items.map((item, i) => i === index ? { ...item, ...update } : item));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !source || !unit || !cut) return;
    // Do not submit an imported candidate if the authoritative term was
    // refreshed or superseded after preview. Normal save validates it again.
    if (prefill && !candidateMatches(prefill.value)) {
      setError('比較候補の対象または現在の契約版が変わりました。最新の条件を確認してください。');
      return;
    }
    setError('');
    setErrorSection(undefined);
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? '').trim();
    if (prefill && (text('from') !== prefill.value.effective_on || text('base') !== prefill.value.candidate_base_yen
      || !text('reason').includes(prefillReason(prefill.value)))) {
      setError('比較候補と入力内容が異なります。候補の内容を確認するか、候補を解除して通常入力してください。');
      return;
    }
    const premiumBps: Policy['premiumBps'] = [null, null, null, null];
    for (const [index, minimum] of floors.entries()) {
      const value = text('premium' + index);
      if (!value) continue;
      const [whole, fraction = ''] = value.split('.');
      const bps = Number(whole + fraction.padEnd(2, '0'));
      if (!Number.isSafeInteger(bps) || bps < minimum || bps > 100000) {
        setErrorSection('premium');
        setError(premiumLabels[index] + 'の割増率は' + minimum / 100 + '%以上で確認してください。');
        return;
      }
      premiumBps[index] = bps;
    }
    if (split && !['visit', 'internal', 'supplement'].some(field => text(field))) {
      setError('適用する区分の時給を入力してください。');
      return;
    }
    if (fixedPay && partial === 'actual') {
      setErrorSection('partial');
      setError('月給や固定額を含む場合は途中入退職の扱いを確認してください。');
      return;
    }
    const from = text('from');
    const until = text('last') ? shiftDay(text('last'), 1) : null;
    if (interim && (!until || until > next.from || (splitEnd && text('last') !== splitEnd))) {
      setError('次の給与条件が始まる前までの期間を指定してください。');
      return;
    }
    if (until && until <= from) {
      setError('最終適用日は適用開始日以降にしてください。');
      return;
    }
    if (new Set(items.map(item => item.label.trim())).size !== items.length) {
      setErrorSection('items');
      setError('同じ項目名があります。名称を区別してください。');
      return;
    }
    await save({
      staffId: person.staffId, contractId: term?.contractId ?? null, previous: term?.id ?? null,
      from, until, reason: text('reason'), request: crypto.randomUUID(),
      ...(interim && { nextTerm: next.id }),
      policy: {
        source, closingDay: Number(cut), shortMonth: short, unit, partial, rounding,
        baseYen: split ? null : text('base'), visitYen: text('visit') || null,
        internalYen: text('internal') || null, supplementYen: text('supplement') || null,
        premiumBasisYen: text('premiumBasis') || null, premiumBps,
        leave, leaveYen: text('leave') || null, items,
      },
    });
  }

  const attention = (section: ConditionSection) => errorSection === section || blockingReason === section;
  return <form onSubmit={submit} onInvalidCapture={event => {
    // Native form validation also runs for collapsed optional inputs that
    // a user has entered. Open before the browser tries to focus the field.
    const details = (event.target as HTMLElement).closest<HTMLDetailsElement>('details[data-condition]');
    if (details) details.open = true;
  }}>
    <Box component="fieldset" disabled={disabled} sx={{ m: 0, p: 0, border: 0, minWidth: 0, maxWidth: '54rem' }}>
      <Stack spacing={2}>
        <SectionCard><Stack spacing={2}>
          <Typography variant="h6" component="h2">{person.name}の給与条件</Typography>
          {known && <Typography variant="body2" color="text.secondary">この期間の承認済み契約の適用期間・算定元等を反映しました。未設定の金額や規程は契約書に沿って入力してください。</Typography>}
          {term && !interim && <Typography variant="body2" color="text.secondary">
            {before ? firstDay + ' から ' + before + ' までの給与条件を追加します。'
              : firstDay > term.from ? firstDay + ' からの給与条件を追加します。'
              : '新しい単価は適用開始日を変更してください。同じ開始日で保存すると訂正になります。'}
            確定済みの明細は変わりません。</Typography>}
          {interim && <Typography variant="body2" color="text.secondary">
            {splitEnd ? firstDay + ' から ' + splitEnd + ' までの給与条件を変更します。'
              : '条件が未設定の期間です。確認した期間の開始日と最終適用日を入力してください。'}
            {next.from} からの給与条件と確定済みの明細は変わりません。
          </Typography>}
          {canImport && <Box component="details">
            <Typography component="summary" variant="body2" sx={{ cursor: 'pointer' }}>比較候補を取り込む</Typography>
            <Stack spacing={1} sx={{ mt: 1 }}>
              {term && <CopyMcpCoordinate label="AI比較用の対象をコピー（金額なし）" text={JSON.stringify({
                organization_id:org,area:'payroll',targets:[{
                  current:{scope:{workspaceId:org,level:'worker',scopeId:person.staffId},settingsVersion:term.id,
                    effectiveOn:firstDay,coverage:'unknown',fields:[{key:'baseYen',type:{kind:'number',canonicalUnit:'JPY'},current:{kind:'unknown'}}]},
                  payroll_term:{contract_id:term.contractId,unit:'hour'},
                }],
              })} />}
              <Typography variant="body2" color="text.secondary">適用開始日を選んで対象をコピーし、AIで資料から候補を作成できます。現在の金額はこの画面で確認します。</Typography>
              <AppTextField label="比較候補（JSON）" multiline minRows={3} value={candidateText}
                onChange={e => { setCandidateText(e.target.value); setCandidateNotice(''); }}
                slotProps={{ htmlInput: { maxLength: 4096 } }} />
              {candidate && candidateMatches(candidate) && <Typography variant="body2">
                {candidate.effective_on} から　基本時給 {term?.policy.baseYen}円 → {candidate.candidate_base_yen}円
                <br />根拠：{candidate.document_id}／{candidate.document_version}／{candidate.clauses.join('・')}
              </Typography>}
              <Box><AppButton type="button" variant="outlined" onClick={importCandidate} disabled={!candidateText.trim()}>
                候補を入力欄へ反映
              </AppButton>{prefill && <AppButton type="button" variant="text" onClick={clearCandidate}>候補を解除</AppButton>}</Box>
              {candidateNotice && <Typography variant="body2" role="status">{candidateNotice}</Typography>}
            </Stack>
          </Box>}
          <Typography component="h3" variant="subtitle1">基本条件</Typography>
          <Box sx={pair}>
            <DateTimeField kind="date" label="適用開始日" name="from" value={firstDay} onChange={e => setFirstDay(e.target.value)} required
              slotProps={{ htmlInput: { min: firstTerm ? undefined : term?.from, max: latestDay } }} />
            <DateTimeField kind="date" label="最終適用日" name="last" required={interim && !splitEnd}
              helperText={interim ? '当日を含む' : before ? '登録済みの条件の前日まで' : '期限がなければ空欄'}
              value={interim ? splitEnd ?? interimLast : before ?? lastDay}
              onChange={e => interim ? setInterimLast(e.target.value) : setLastDay(e.target.value)}
              slotProps={{ htmlInput: { readOnly: !!(before || splitEnd),
                min: interim ? firstDay : undefined, max: interim ? latestDay : undefined } }} />
          </Box>
          <Typography variant="body2" color="text.secondary">給与期間は締日から決まります。外部の給与計算を利用する場合だけ外部照合を選択してください。</Typography>
          <Box sx={pair}>
            <SelectField label="給与の計算方法" value={source} onChange={setSource} required disabled={disabled} options={[
              { value: 'internal', label: 'CareRecordで算定' }, { value: 'external-confirmed', label: '外部の確定結果と照合' },
            ]} />
            <SelectField label="締日" value={cut} onChange={setCut} required disabled={disabled} options={cuts} />
            {Number(cut) >= 29 && <SelectField label="締日が存在しない月" value={short} onChange={setShort} disabled={disabled} options={[
              { value: 'hold', label: '該当期間を保留' }, { value: 'last', label: '月末に繰り上げる' },
            ]} />}
          </Box>
          <Box sx={pair}>
            <SelectField label="給与区分" value={unit} required disabled={disabled} onChange={value => {
              setUnit(value);
              clearCandidate();
              if (value !== 'month' && leave === 'included-monthly') setLeave('hold');
            }} options={[
              { value: 'hour', label: '時給' }, { value: 'split', label: '区分別時給' },
              { value: 'day', label: '日給' }, { value: 'month', label: '月給' },
            ]} />
            {unit && !split && <Decimal key={unit + ':' + (prefill?.nonce ?? 0)} name="base" required
              label={({ hour: '時給', day: '日給', month: '月給' })[unit] + '（円）'} initial={prefill && unit === 'hour' ? prefill.value.candidate_base_yen : old?.unit === unit ? old.baseYen : known?.unit === unit ? known.baseYen : null} />}
            {split && <>
              <Decimal name="visit" label="訪問時給（円）" initial={old?.visitYen} />
              <Decimal name="internal" label="内勤時給（円）" initial={old?.internalYen} />
              <Decimal name="supplement" label="補完時給（円）" initial={old?.supplementYen} />
            </>}
          </Box>
          {(unit === 'day' || items.some(item => item.unit === 'day')) && <Typography variant="body2">
            日給と勤務日数に応じた手当は、勤務を開始した日で数えます。日付をまたいで継続する勤務は始業日の1日分です。
          </Typography>}
          {source === 'external-confirmed' && <Alert severity="info">
            給与管理で外部の控除前総額・実働秒と照合します。一致するまで確定できません。
          </Alert>}
        </Stack></SectionCard>

        <Box component="section" sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
          <Typography component="h3" variant="subtitle1" gutterBottom>必要な給与条件</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>該当する実績・規程に合わせて設定します。</Typography>
          <ConditionDisclosure section="premium" label="割増"
            summary={old?.premiumBps.some(value => value != null) || old?.premiumBasisYen ? '登録内容あり' : '未設定の率は実績がある期間のみ要確認'}
            required={attention('premium')}>
            <Typography variant="body2">割増率には通常分を含めず、追加分だけを入力してください。</Typography>
            <Box sx={pair}>
              {premiumLabels.map((label, i) => <Decimal key={label} name={'premium' + i} label={label + '（%）'} places={2}
                initial={old?.premiumBps[i] == null ? null : String(old.premiumBps[i] / 100)} />)}
              <Decimal name="premiumBasis" label="割増基礎時給（円）" initial={old?.premiumBasisYen ?? known?.premiumBasisYen} />
            </Box>
            <Typography variant="body2" color="text.secondary">
              {unit === 'hour' ? '割増基礎時給が空欄の場合は、設定した時給を基礎にします。'
                : '時間外・休日・深夜の勤務がある場合は、規程で確認した割増基礎時給が必要です。'}
            </Typography>
          </ConditionDisclosure>
          <ConditionDisclosure section="leave" label="有給休暇"
            summary={{ hold: '実績がある期間を保留', hour: '時間単価で加算', 'included-monthly': '月給に含める' }[leave]}
            required={attention('leave') || leave === 'hour'}>
            <Box sx={pair}>
              <SelectField label="有給休暇" value={leave} disabled={disabled} onChange={setLeave} options={[
                { value: 'hold', label: '実績がある期間を保留' }, { value: 'hour', label: '有給の時間単価で加算' },
                { value: 'included-monthly', label: '月給に含める', disabled: unit !== 'month' },
              ]} />
              {leave === 'hour' && <Decimal name="leave" required label="有給の時間単価（円）" initial={old?.leaveYen} />}
            </Box>
          </ConditionDisclosure>
          <ConditionDisclosure section="items" label="手当・経費"
            summary={items.length ? items.length + '項目' : '必要な場合のみ追加'}
            required={attention('items') || items.some(item => !item.label.trim() || !item.rateYen)}>
            {items.map((item, i) => <Stack key={i} spacing={1.5}>
              <Divider />
              <Box sx={pair}>
                <AppTextField label="項目名" required value={item.label} onChange={e => updateItem(i, { label: e.target.value })}
                  slotProps={{ htmlInput: { maxLength: 80 } }} />
                <SelectField label="種類" value={item.kind} disabled={disabled}
                  options={[{ value: 'allowance', label: '手当' }, { value: 'expense', label: '経費（別精算）' }]}
                  onChange={kind => updateItem(i, item.unit === 'actual' ? { kind, unit: 'fixed', rateYen: '' } : { kind })} />
                <SelectField label="計算単位" value={item.unit} disabled={disabled}
                  options={[...units, { value: 'actual', label: '実費', disabled: item.kind !== 'expense' }]}
                  onChange={value => updateItem(i, { unit: value, rateYen: value === 'actual' ? '0' : item.unit === 'actual' ? '' : item.rateYen })} />
                {item.unit !== 'actual' && <AppTextField label="単価（円）" required value={item.rateYen}
                  onChange={e => updateItem(i, { rateYen: e.target.value })}
                  slotProps={{ htmlInput: { inputMode: 'decimal', pattern: '(0|[1-9][0-9]{0,8})(\\.[0-9]{1,18})?', maxLength: 28 } }} />}
              </Box>
              <AppButton type="button" variant="text" onClick={() => setItems(items.filter((_, index) => index !== i))}>この項目を外す</AppButton>
            </Stack>)}
            <Box><AppButton variant="outlined" type="button" disabled={disabled || items.length >= 32}
              onClick={() => setItems([...items, { label: '', kind: 'allowance', unit: 'fixed', rateYen: '' }])}>手当・経費を追加</AppButton></Box>
            <Typography variant="body2">回数・距離・実費は給与管理で期間ごとに入力します。</Typography>
          </ConditionDisclosure>
          <ConditionDisclosure section="partial" label="途中入退職"
            summary={{ hold: '未確認時は保留', actual: '在籍中の実績で計算', full: '固定額は満額' }[partial]}
            required={attention('partial') || fixedPay && partial === 'actual'}>
            <Box sx={pair}>
              <SelectField label="途中入退職" value={partial} onChange={setPartial} disabled={disabled} options={[
                { value: 'hold', label: '該当期間を保留' }, { value: 'actual', label: '在籍中の実績で計算', disabled: fixedPay },
                { value: 'full', label: '固定額は満額、ほかは在籍中の実績' },
              ]} />
            </Box>
          </ConditionDisclosure>
          <ConditionDisclosure section="rounding" label="端数処理"
            summary={rounding === 'none' ? '未確認の円未満は保留' : '規程に従い円未満を切り上げ'}
            required={attention('rounding')}>
            <Box sx={pair}>
              <SelectField label="給与総額の端数処理" value={rounding} disabled={disabled} onChange={setRounding} options={[
                { value: 'none', label: '丸めない（端数は保留）' },
                { value: 'confirmed-final-yen-ceiling', label: '規程に従い円未満を切り上げ' },
              ]} />
            </Box>
          </ConditionDisclosure>
        </Box>
        {term && <AppTextField label="変更理由" name="reason" required value={reasonDraft} onChange={e => setReasonDraft(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} />}
        {error && <Alert severity="warning">{error}</Alert>}
        <AppButton type="submit" disabled={disabled} loading={saving} sx={{ alignSelf: "flex-start" }}>給与条件を保存</AppButton>
      </Stack>
    </Box>
  </form>;
}
