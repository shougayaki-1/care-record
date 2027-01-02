'use client';

import { useCallback, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useWorkspace } from '@/context/WorkspaceContext';
import { AppButton, AppTextField, EmptyState, PageBody, PageHeader, PageLayout, SectionCard, SelectField } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { getPayrollRegister, getPayrollTerms, savePayrollTerms } from '@/app/actions/normalPayroll';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { ActionResultError, readActionResult } from '@/utils/actionResult';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import type { Row, TermsInput } from '@/features/attendance/payroll/schema';
import {
  approvedForMonth, currentMonth, dateRange, heldMessage, payrollResolution, personLabel, resultNotice, rowKey, shiftDay, timeLabel, unknownNotice, validMonth, type Notice,
} from '@/features/attendance/payroll/presentation';
import { LoadState, renderQueryError, usePayrollWorkspace } from '@/features/attendance/payroll/workspace';
import { payrollHref, payrollLocation, payrollReturnQuery, payrollRowMatches, payrollSetupReturn, periodKey, type PayrollLocation } from '@/features/attendance/payroll/location';
import { TermsForm } from './TermsForm';
import { FormerWindow } from './FormerWindow';

type Initial = { month?: string; staff?: string; contract?: string; embedded?: boolean; inSettings?: boolean };

type RegisterLink = { origin?: PayrollLocation; linked: boolean; registerMonth?: string };

// Older register links have only a month and list filters. Direct settings
// and embedded staff editors do not need a register lookup.
function registerLink({ embedded, staff, month, contract }: Initial, params: ReturnType<typeof useSearchParams>): RegisterLink {
  if (embedded) return { linked: false };
  const origin = params.has('payrollMonth') || params.has('payrollPeriod') ? payrollLocation(params) : undefined;
  const exact = params.has('payrollRow') || params.has('payrollStatement');
  const [rowStaff, rowContract] = origin?.row?.split('/') ?? [];
  const linked = exact || (staff !== undefined && !!origin) || (contract !== undefined && month !== undefined);
  const requested = month ?? params.get('payrollMonth') ?? undefined;
  const staffFilter = params.get('payrollStaff');
  if (!linked || !staff || !validMonth(requested) || (exact && (rowStaff !== staff || rowContract !== (contract ?? '')))
    || (origin && origin.month !== requested)
    || (params.has('payrollMonth') && params.get('payrollMonth') !== requested)
    || (staffFilter !== null && staffFilter !== 'all' && staffFilter !== staff)
    || (params.has('payrollPeriod') && params.get('payrollPeriod') !== origin?.filter)
    || ['payrollMonth', 'payrollStaff', 'payrollPeriod'].some(key => params.getAll(key).length > 1)) {
    return { origin: origin && { ...origin, row: undefined, statement: undefined, day: undefined }, linked };
  }
  return { origin, linked, registerMonth: requested };
}

export function PayrollSettingsPage(props: Initial) {
  const workspace = usePayrollWorkspace();
  const params = useSearchParams();
  if (!workspace) return null;
  const link = registerLink(props, params);
  // An explicit candidate version only selects a record already loaded
  // through the existing authorized settings query; it grants no access.
  const terms=params.getAll('payrollTerm');
  const requestedTerm=!props.embedded&&!link.linked&&props.staff&&props.contract&&terms.length
    ? terms.length===1&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(terms[0])?terms[0]:'invalid'
    : undefined;
  const key = JSON.stringify(props.embedded ? [props.staff, props.contract] : [props, link,requestedTerm]);
  return <Settings key={workspace.key + key} org={workspace.org} {...props} {...link} requestedTerm={requestedTerm} />;
}

function matchingRow(rows: Row[], origin?: PayrollLocation) {
  const matches = rows.filter(row => origin?.row ? payrollRowMatches(origin, row)
    : !origin || origin.filter === 'all' || periodKey(row) === origin.filter);
  return matches.length === 1 && matches[0].canManage && matches[0].reason !== 'archive' ? matches[0] : undefined;
}

function Settings({ org, staff, month, contract, embedded, inSettings, origin, linked, registerMonth, requestedTerm }: Initial & RegisterLink & { org: string; requestedTerm?: string }) {
  const { currentOrg } = useWorkspace();
  const [selected, setSelected] = useState<string>();
  const [choosingStaff, setChoosingStaff] = useState(false);
  const [staffSearch, setStaffSearch] = useState('');
  const [choice, setChoice] = useState<string>();
  const [initialTerm, setInitialTerm] = useState<{ id: string; row?: string; statement?: string }>();
  const [notice, setNotice] = useState<Notice>();
  const [saveReason, setSaveReason] = useState<string>();
  const [savedSetup, setSavedSetup] = useState<{ staffId: string; id?: string; contractId?: string; from?: string }>();
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  // A single refresh replaces both snapshots. Only an authorized management
  // target from a register link needs this second, separately scoped read.
  const load = useCallback(async () => {
    const session = captureWorkspaceSession();
    const settings = await readActionResult(getPayrollTerms(org));
    const rows = !session.aborted && registerMonth && settings.staff.some(p => p.staffId === staff)
      ? (await readActionResult(getPayrollRegister(org, registerMonth))).rows
        .filter(row => row.staffId === staff)
      : [];
    return { ...settings, rows };
  }, [org, registerMonth, staff]);
  const query = useRecordQuery({
    organizationId: org, queryKey: 'payroll-terms', empty: null, load, onError: renderQueryError,
  });
  const people = query.data?.staff ?? [];
  const staffId = selected ?? staff;
  if (!linked && staffId === undefined && contract === undefined && people.length === 1) {
    setSelected(people[0].staffId);
  }
  const person = people.find(p => p.staffId === staffId);
  const active = person?.terms.filter(t => t.active) ?? [];
  const fromLink = selected === undefined && choice === undefined;
  const row = fromLink && linked ? matchingRow((query.data?.rows ?? []).filter(row => row.contractId === contract), origin) : undefined;
  const start = row?.periodStart;
  const end = row?.periodEnd;
  const inconsistent = fromLink && linked && (!row || (initialTerm && (
    initialTerm.row !== rowKey(row) || initialTerm.statement !== (row.statementId ?? undefined))));
  // Do not derive a closing cycle locally. The register identifies the exact
  // payroll period, and its contract can cover only part of that period.
  const from = row?.contractStart ?? start;
  const until = row?.contractEnd ?? end;
  const explicit = fromLink && contract !== undefined;
  const matched = explicit ? active.find(t => t.contractId === contract && (!requestedTerm || t.id===requestedTerm) && (!linked || (from && until
    && t.from < until && (!t.effectiveUntil || t.effectiveUntil > from)))) : undefined;
  const suggested = explicit ? matched : row ? undefined : active[0];
  if (person && !initialTerm && !choice && !inconsistent && (!explicit || matched)) {
    setInitialTerm({ id: suggested?.id ?? 'new', row: row && rowKey(row), statement: row?.statementId ?? undefined });
  }
  const version = choice ?? initialTerm?.id;
  const chosen = active.find(t => t.id === version);
  const unavailable = inconsistent || (explicit && (!matched || matched.id !== version)) ||
    (version !== undefined && version !== 'new' && !chosen);
  const disabled = saving || query.loading || !query.data?.enabled;
  const selectedMonth = month && validMonth(month) ? month : registerMonth ?? currentMonth();
  const known = !chosen && !person?.terms.length ? approvedForMonth(person?.known, selectedMonth) : undefined;
  const back = origin ?? { month: selectedMonth, staff: person?.staffId ?? 'all', page: 0, filter: 'all' };
  const backScope = !origin?.row && initialTerm?.row
    ? { ...back, row: initialTerm.row, statement: initialTerm.statement } : back;
  // An unregistered row has no period/contract yet. Only a known successful
  // save, the exact re-read term and a unique row in the original month may
  // advance it to its new identity. Never infer a calendar-month contract.
  const registeredTerms = savedSetup?.id && !query.loading && savedSetup.staffId === person?.staffId
    ? active.filter(term => term.id === savedSetup.id) : [];
  const registeredTerm = savedSetup && registeredTerms.length === 1 && registeredTerms[0].from === savedSetup.from
    && (!savedSetup.contractId || registeredTerms[0].contractId === savedSetup.contractId) ? registeredTerms[0] : undefined;
  const returnScope = savedSetup && savedSetup.staffId === person?.staffId
    ? payrollSetupReturn(backScope, savedSetup.staffId, registeredTerm?.contractId, query.data?.rows)
    : backScope;
  const destination = payrollHref(returnScope);
  const blockingReason = saveReason ?? (!unavailable && row?.reason && payrollResolution(row.reason) === 'conditions' ? row.reason : undefined);
  const employerHref = '/app/attendance-v2/settings?settingsPane=office&' + payrollReturnQuery(backScope);

  async function save(input: TermsInput) {
    if (disabled || busy.current || unavailable) return;
    busy.current = true;
    const lifetime = captureWorkspaceSession();
    setSaving(true);
    setNotice(undefined);
    setSaveReason(undefined);
    try {
      const result = await readActionResult(savePayrollTerms(org, input));
      if (lifetime.aborted) return;
      setNotice(resultNotice(result, '給与条件を保存しました。'));
      if (result.status === 'held') setSaveReason(result.reason);
      else {
        setChoice(result.id);
        if (backScope.row === input.staffId + '///' && fromLink) {
          setSavedSetup({ staffId: input.staffId, id: result.id, from: input.from });
        } else if (savedSetup) {
          // A same-start correction supersedes its previous term. Keep the
          // original return target, but re-read only the exact new receipt;
          // any other edit or ambiguous result returns to the scoped list.
          const correction = registeredTerm && savedSetup.staffId === input.staffId
            && registeredTerm.id === input.previous && registeredTerm.contractId === input.contractId
            && registeredTerm.from === input.from;
          setSavedSetup(correction
            ? { staffId: input.staffId, id: result.id, contractId: registeredTerm.contractId, from: input.from }
            : { staffId: savedSetup.staffId });
        }
      }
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

  function selectStaff(id: string) {
    setSelected(id); setInitialTerm(undefined); setChoice(undefined); setNotice(undefined);
    setSavedSetup(undefined); setSaveReason(undefined);
    setChoosingStaff(false); setStaffSearch('');
  }
  const labelFor = (p: typeof people[number]) => personLabel(p, people)
    + (p.groupName ? ' ・ ' + p.groupName : '') + (p.archived ? '（名簿アーカイブ）' : '');
  const conditionStatus = (p: typeof people[number]) => p.terms.some(t=>t.active)
    ? '条件の登録あり' : p.terms.length ? '条件の登録履歴あり' : p.known?.length ? '承認済み条件あり' : '給与条件未登録';
  const editor = !query.data ? <LoadState error={query.error} retry={query.refresh} /> :
      people.length === 0 ? <EmptyState title="担当する職員がいません" description="職員名簿と給与管理の担当範囲をご確認ください。" /> :
      <Stack spacing={2}>
        {!query.data.enabled && <Alert severity="info">利用停止中です。保存はできません。</Alert>}
        {(!embedded || !person || unavailable || active.length > 0 || !person.employerKnown) && <SectionCard><Stack spacing={2}>
          {!embedded && (inSettings ? <Stack spacing={1.5}>
            {person && !choosingStaff ? <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between">
              <Box>
                <Typography>{labelFor(person)}</Typography>
                <Typography variant="body2" color="text.secondary">{conditionStatus(person)}</Typography>
              </Box>
              <AppButton variant="text" disabled={saving} onClick={() => setChoosingStaff(true)}>職員を変更</AppButton>
            </Stack> : <>
              <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center">
                <AppTextField label="職員名で検索" value={staffSearch} disabled={saving}
                  onChange={e => setStaffSearch(e.target.value)} />
                {person && <AppButton variant="text" disabled={saving} onClick={() => setChoosingStaff(false)}>キャンセル</AppButton>}
              </Stack>
              <Stack component="ul" aria-label="給与条件を設定する職員" spacing={0}
                sx={{ p: 0, m: 0, listStyle: 'none', maxHeight: '22rem', overflowY: 'auto' }}>
                {people.filter(p => labelFor(p).toLowerCase().includes(staffSearch.trim().toLowerCase())).map(p =>
                  <Box key={p.staffId} component="li" sx={{ display:'flex', alignItems:'center', flexWrap:'wrap', borderBottom: 1, borderColor: 'divider' }}>
                    <AppButton variant="text" disabled={saving} aria-pressed={person?.staffId === p.staffId}
                      onClick={() => selectStaff(p.staffId)} sx={{ flex:'1 1 11rem', minWidth:0, justifyContent: 'flex-start', textAlign: 'left', borderRadius: 0 }}>
                      {labelFor(p)}
                    </AppButton>
                    <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py:0.5 }}>{conditionStatus(p)}</Typography>
                  </Box>)}
              </Stack>
              {!people.some(p => labelFor(p).toLowerCase().includes(staffSearch.trim().toLowerCase())) &&
                <Typography color="text.secondary">対象の職員がいません。</Typography>}
            </>}
          </Stack> : <SelectField label="職員" value={person?.staffId ?? ''} disabled={saving}
            options={people.map(p => ({ value: p.staffId, label: labelFor(p) }))}
            onChange={selectStaff} />)}
          {!person && (linked || staffId !== undefined || contract !== undefined) && <Alert severity="warning">
            指定した職員の給与条件を確認できません。対象と担当範囲を確認してください。
          </Alert>}
          {person && unavailable && <Alert severity="warning">
            指定した契約と適用期間を確認できません。契約を選び直してください。
          </Alert>}
          {person && fromLink && !inconsistent && start && end && <Typography>給与期間　{dateRange(start, end)}</Typography>}
          {person && !person.employerKnown && <Alert severity="warning">
            現在の雇用主を確認できません。対象期間に正しい雇用関係が必要です。
            {currentOrg?.role === 'owner'
              ? <AppButton variant="text" href={employerHref}>雇用主を確認</AppButton>
              : <Typography variant="body2">事業所オーナーに雇用主の確認を依頼してください。</Typography>}
          </Alert>}
          {person && (active.length > 0 || unavailable) && <SelectField label="契約と適用期間" value={unavailable ? '' : chosen?.id ?? 'new'} disabled={saving}
            options={[...active.map(t => ({ value: t.id, label: t.from + ' ～ ' + (t.effectiveUntil ? shiftDay(t.effectiveUntil, -1) : '継続中')
              + ' ・ ' + (t.policy.closingDay ? t.policy.closingDay + '日締め' : '月末締め') })), { value: 'new', label: '別の契約を追加' }]}
            onChange={v => { setChoice(v); setNotice(undefined); setSaveReason(undefined); setSavedSetup(undefined); }} />}
          {!unavailable && chosen && <Stack spacing={0.5}>
            <Typography variant="body2">選択中の給与条件　{chosen.from} ～ {chosen.effectiveUntil ? shiftDay(chosen.effectiveUntil,-1) : '継続中'}</Typography>
            <Typography color="text.secondary" variant="body2">登録　{timeLabel(chosen.at)}　{chosen.policy.closingDay ? chosen.policy.closingDay+'日' : '月末'}締め</Typography>
          </Stack>}
        </Stack></SectionCard>}
        {!notice && blockingReason && <Alert severity="warning">{heldMessage(blockingReason)}</Alert>}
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
        {!unavailable && person && <TermsForm org={org} key={person.staffId + (chosen?.id ?? (known ? JSON.stringify(known) : 'new'))} person={person} known={known}
          term={chosen} save={save} disabled={disabled} saving={saving} blockingReason={blockingReason} />}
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
  if (inSettings) return <Stack spacing={2}>
    <Stack direction="row" justifyContent="flex-end">
      <AppButton href={destination} variant="text" disabled={saving || Boolean(savedSetup && query.loading)}>給与一覧へ</AppButton>
    </Stack>
    {editor}
  </Stack>;
  return <PageLayout><PageBody maxWidth="md">
    <PageHeader title="給与設定"
      actions={<AppButton href={destination} variant="outlined" disabled={saving || Boolean(savedSetup && query.loading)}>給与一覧へ</AppButton>} />
    {editor}
  </PageBody></PageLayout>;
}
