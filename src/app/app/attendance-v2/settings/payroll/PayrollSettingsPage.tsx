'use client';

import { useCallback, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AppButton, EmptyState, PageBody, PageHeader, PageLayout, SectionCard, SelectField } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { getPayrollTerms, savePayrollTerms } from '@/app/actions/normalPayroll';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { ActionResultError, readActionResult } from '@/utils/actionResult';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import type { PayrollSettings, TermsInput } from '@/features/attendance/payroll/schema';
import {
  approvedForMonth, currentMonth, dateRange, personLabel, resultNotice, shiftDay, timeLabel, unknownNotice, validMonth, type Notice,
} from '@/features/attendance/payroll/presentation';
import { LoadState, renderQueryError, usePayrollWorkspace } from '@/features/attendance/payroll/workspace';
import { payrollHref, payrollLocation } from '@/features/attendance/payroll/location';
import { TermsForm } from './TermsForm';
import { FormerWindow } from './FormerWindow';

type Initial = { month?: string; staff?: string; contract?: string; embedded?: boolean };

export function PayrollSettingsPage(props: Initial) {
  const workspace = usePayrollWorkspace();
  if (!workspace) return null;
  return <Settings key={workspace.key + JSON.stringify(props.embedded ? [props.staff, props.contract] : props)} org={workspace.org} {...props} />;
}

function Settings({ org, staff, month, contract, embedded }: Initial & { org: string }) {
  const params = useSearchParams();
  const [selected, setSelected] = useState<string>();
  const [choice, setChoice] = useState<string>();
  const [initialTerm, setInitialTerm] = useState<{ staffId: string; id: string }>();
  const [notice, setNotice] = useState<Notice>();
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  // useRecordQuery subscribes by loader identity.
  const load = useCallback(() => readActionResult(getPayrollTerms(org)), [org]);
  const query = useRecordQuery<PayrollSettings | null>({
    organizationId: org, queryKey: 'payroll-terms', empty: null, load, onError: renderQueryError,
  });
  const people = query.data?.staff ?? [];
  const staffId = selected ?? staff;
  const person = staffId !== undefined ? people.find(p => p.staffId === staffId)
    : contract === undefined && people.length === 1 ? people[0] : undefined;
  const active = person?.terms.filter(t => t.active) ?? [];
  const origin = !embedded && params.has('payrollMonth') ? payrollLocation(params) : undefined;
  const row = origin?.row?.split('/');
  const [rowStaff, rowContract, start, end] = row ?? [];
  const fromLink = selected === undefined && choice === undefined;
  const inconsistent = fromLink && !embedded && params.has('payrollRow') &&
    (!row || rowStaff !== staffId || rowContract !== (contract ?? '') || origin?.month !== month);
  // A contract can have several rates. The register's end is exclusive,
  // and its filter can differ from the selected staff and period.
  const matched = fromLink && contract !== undefined ? active.find(t => t.contractId === contract && (!start
    || (t.from < end && (!t.effectiveUntil || t.effectiveUntil > start)))) : undefined;
  // Resolve the initial version once per person, including the ordinary list
  // default. A focus refresh must not silently replace an unsaved contract.
  const explicit = fromLink && contract !== undefined;
  const suggested = explicit ? matched : fromLink && rowContract === '' ? undefined : active[0];
  const pinned = person && initialTerm?.staffId === person.staffId ? initialTerm.id : undefined;
  if (person && suggested && !pinned && !choice && !inconsistent) {
    setInitialTerm({ staffId: person.staffId, id: suggested.id });
  }
  const version = choice ?? pinned;
  const chosen = active.find(t => t.id === version);
  const unavailable = inconsistent || (explicit && (!matched || matched.id !== pinned)) ||
    (version !== undefined && version !== 'new' && !chosen);
  const disabled = saving || query.loading || !query.data?.enabled;
  const selectedMonth = month && validMonth(month) ? month : currentMonth();
  const known = !chosen && !person?.terms.length ? approvedForMonth(person?.known, selectedMonth) : undefined;
  const destination = payrollHref(origin ?? { month: selectedMonth, staff: person?.staffId ?? 'all', page: 0, filter: 'all' });

  async function save(input: TermsInput) {
    if (disabled || busy.current || unavailable) return;
    busy.current = true;
    const lifetime = captureWorkspaceSession();
    setSaving(true);
    setNotice(undefined);
    try {
      const result = await readActionResult(savePayrollTerms(org, input));
      if (lifetime.aborted) return;
      setNotice(resultNotice(result, '給与条件を保存しました。'));
      if (result.status !== 'held') setChoice(result.id);
      else if (result.reason === 'stale') setChoice(input.previous ?? 'new');
    } catch (error) {
      if (!lifetime.aborted) setNotice(error instanceof ActionResultError && error.code === 'VALIDATION_ERROR'
        ? { severity: 'warning', text: error.message } : unknownNotice);
    } finally {
      if (!lifetime.aborted) {
        await query.refresh();
        busy.current = false;
        setSaving(false);
      }
    }
  }

  const editor = !query.data ? <LoadState error={query.error} retry={query.refresh} /> :
      people.length === 0 ? <EmptyState title="担当する職員がいません" description="職員名簿と給与管理の担当範囲をご確認ください。" /> :
      <Stack spacing={2}>
        {!query.data.enabled && <Alert severity="info">利用停止中です。保存はできません。</Alert>}
        {(!embedded || !person || unavailable || active.length > 0 || !person.employerKnown) && <SectionCard><Stack spacing={2}>
          {!embedded && <SelectField label="職員" value={person?.staffId ?? ''} disabled={saving}
            options={people.map(p => ({ value: p.staffId, label: personLabel(p, people)
              + (p.groupName ? ' ・ ' + p.groupName : '') + (p.archived ? '（名簿アーカイブ）' : '') }))}
            onChange={v => { setSelected(v); setInitialTerm(undefined); setChoice(undefined); setNotice(undefined); }} />}
          {!person && (staffId !== undefined || contract !== undefined) && <Alert severity="warning">
            指定した職員の給与条件を確認できません。対象と担当範囲を確認してください。
          </Alert>}
          {person && unavailable && <Alert severity="warning">
            指定した契約と適用期間を確認できません。契約を選び直してください。
          </Alert>}
          {person && fromLink && !inconsistent && start && end && <Typography>給与期間　{dateRange(start, end)}</Typography>}
          {person && (active.length > 0 || unavailable) && <SelectField label="契約と適用期間" value={unavailable ? '' : chosen?.id ?? 'new'} disabled={saving}
            options={[...active.map(t => ({ value: t.id, label: t.from + ' ～ ' + (t.effectiveUntil ? shiftDay(t.effectiveUntil, -1) : '継続中')
              + ' ・ ' + (t.policy.closingDay ? t.policy.closingDay + '日締め' : '月末締め') })), { value: 'new', label: '別の契約を追加' }]}
            onChange={v => { setChoice(v); setNotice(undefined); }} />}
          {person && !person.employerKnown && <Alert severity="warning">
            雇用主を確認できません。事業所管理者が勤怠・給与設定で所属先を確認してください。
          </Alert>}
        </Stack></SectionCard>}
        {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}
        {!unavailable && person?.former && person.until && <FormerWindow key={person.staffId} org={org} former={person.former}
          staffId={person.staffId} firstDay={person.until} disabled={disabled} saving={setSaving} refresh={query.refresh} />}
        {!unavailable && person?.known?.some(t => t.covered) && <SectionCard><Stack spacing={1}>
          <Typography variant="h6" component="h2">明細のある期間の承認済み条件</Typography>
          {person.known.filter(t => t.covered).map((t, i) =>
            <Typography key={i} variant="body2">{dateRange(t.from, t.until)}
              {t.unit && '　' + ({ month: '月給', day: '日給', hour: '時給' })[t.unit]}
              {t.baseYen && ' ' + t.baseYen + '円'}
              {t.premiumBasisYen && '　割増基礎時給 ' + t.premiumBasisYen + '円'}</Typography>)}
          <AppButton variant="text" href={destination}>給与一覧で明細を確認</AppButton>
        </Stack></SectionCard>}
        {!unavailable && person && <TermsForm key={person.staffId + (chosen?.id ?? (known ? JSON.stringify(known) : 'new'))} person={person} known={known}
          term={chosen} save={save} disabled={disabled} saving={saving} />}
        {!unavailable && person && person.terms.length > 0 && <SectionCard><Stack spacing={1}>
          <Typography variant="h6" component="h2">設定の変更履歴</Typography>
          {person.terms.map(t => <details key={t.id}>
            <Box component="summary" sx={{ minHeight: 44, cursor: 'pointer', py: 1 }}>
              {timeLabel(t.at)}　{t.from} 適用開始　{t.active ? '' : '訂正前'}
            </Box>
            <Typography variant="body2">{t.policy.closingDay || '月末'}{t.policy.closingDay ? '日' : ''}締め
              {t.policy.unit === 'split' ? '　訪問・内勤・補完別' : '　基本給 ' + t.policy.baseYen + '円'}
              {t.reason && '　' + t.reason}</Typography>
          </details>)}
        </Stack></SectionCard>}
      </Stack>;

  if (embedded) return editor;
  return <PageLayout><PageBody maxWidth="md">
    <PageHeader title="給与設定"
      actions={<AppButton href={destination} variant="outlined">給与一覧へ</AppButton>} />
    {editor}
  </PageBody></PageLayout>;
}
