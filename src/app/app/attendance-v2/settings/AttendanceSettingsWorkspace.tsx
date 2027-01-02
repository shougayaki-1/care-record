'use client';

import { useContext, useId, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { z } from 'zod';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Alert, Box, Stack, Tab, Tabs, Typography } from '@/components/ui/mui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { AttendanceSettingsPanel } from '@/features/attendance/AttendanceSettingsPanel';
import { OfficeChanged, useAttendancePermission } from '@/features/attendance/AttendanceNavigation';
import { attendanceNavigation, destinations } from '@/features/attendance/navigation';
import { sourceReturnHref } from '@/features/attendance/work/sourceLocation';
import { payrollHref, payrollLocation } from '@/features/attendance/payroll/location';
import { validMonth } from '@/features/attendance/payroll/presentation';
import { WorkSettingsEditor } from './work/WorkSettingsEditor';
import { PayrollSettingsPage } from './payroll/PayrollSettingsPage';

type Pane = 'office' | 'rules' | 'individual' | 'payroll';
type PayrollTarget = { staff?: string; month?: string; contract?: string };
type Props = {
  org: string;
  canWork: boolean;
  canPayroll: boolean;
  owner: boolean;
  initialPane?: Pane;
  payrollTarget?: PayrollTarget;
  onStaffLoaded?: (staff: { id: string; name: string }[] | null) => void;
  persistChoice?: boolean;
  ruleDate?: string;
  targetStaff?: string;
};

// A single settings workspace for the normal office settings and the specialist
// routes. Editors keep their existing server-side grants and save boundaries.
export function AttendanceSettingsPanels({
  org, canWork, canPayroll, owner, initialPane, payrollTarget, onStaffLoaded, persistChoice, ruleDate, targetStaff,
}: Props) {
  const changed = useContext(OfficeChanged);
  const tabs: { id: Pane; label: string }[] = [
    ...(owner ? [{ id: 'office' as const, label: '運用' }] : []),
    ...(canWork ? [
      { id: 'rules' as const, label: '勤務規則' },
      { id: 'individual' as const, label: '休日・休暇・上限' },
    ] : []),
    ...(canPayroll ? [{ id: 'payroll' as const, label: '給与条件' }] : []),
  ];
  const prefix = useId();
  const fallback = canWork ? 'rules' : tabs[0]?.id;
  const [pane, setPane] = useState(initialPane ?? fallback);
  const [requestedPane, setRequestedPane] = useState(initialPane);
  if (requestedPane !== initialPane) {
    setRequestedPane(initialPane);
    // In-page changes preserve editors, while an explicit link or Back to a
    // different settings pane must also select that destination.
    setPane(initialPane ?? fallback);
  }
  const [visited, setVisited] = useState<Pane[]>(pane ? [pane] : []);
  const active = tabs.some(tab => tab.id === pane) ? pane : fallback;
  const denied = initialPane && !tabs.some(tab => tab.id === initialPane);
  const hasVisited = (id: Pane) => active === id || visited.includes(id);
  const workActive = active === 'rules' || active === 'individual';
  const [workSection, setWorkSection] = useState<'rules' | 'individual'>(active === 'individual' ? 'individual' : 'rules');
  if (workActive && active !== workSection) setWorkSection(active);
  if (active && !visited.includes(active)) setVisited([...visited, active]);
  if (!active) return <Alert severity="info">現在の権限で編集できる勤怠・給与設定はありません。</Alert>;

  function select(id: Pane) {
    if (!tabs.some(tab => tab.id === id)) return;
    setPane(id);
    setVisited(items => items.includes(id) ? items : [...items, id]);
    if (persistChoice) {
      const url = new URL(window.location.href);
      url.searchParams.set('settingsPane', id);
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  }
  return <Stack spacing={2} sx={{ minWidth: 0 }}>
    {denied && <Typography color="text.secondary" role="status">指定された設定は現在の権限では編集できません。設定の担当者に確認してください。</Typography>}
    <Tabs value={active} onChange={(_, id: Pane) => select(id)} aria-label="勤怠・給与設定"
      variant="scrollable" allowScrollButtonsMobile sx={{ borderBottom: 1, borderColor: 'divider' }}>
      {tabs.map(tab => <Tab key={tab.id} value={tab.id} label={tab.label}
        id={prefix + tab.id} aria-controls={prefix + 'panel-' + tab.id}
        sx={{ px: 1, minWidth: 0 }} />)}
    </Tabs>
    {owner && <Box role="tabpanel" id={prefix + 'panel-office'} aria-labelledby={prefix + 'office'} hidden={active !== 'office'}>
      {hasVisited('office') && <Stack spacing={2}>
        <AttendanceSettingsPanel key={org} section="office" organizationId={org} onOfficeChanged={changed} />
        <Stack direction="row" flexWrap="wrap" useFlexGap gap={1}>
          <AppButton variant="text" href="/app/staff/attendance">職員の所属・在籍を確認</AppButton>
          <AppButton variant="text" href="/app/accounts/attendance">担当範囲を設定</AppButton>
        </Stack>
      </Stack>}
    </Box>}
    {canWork && <>
      {/* Keep a single editor and its loaded data / drafts alive between the two work tabs. */}
      {workSection !== 'rules' && <Box role="tabpanel" id={prefix + 'panel-rules'} aria-labelledby={prefix + 'rules'} hidden />}
      {workSection !== 'individual' && <Box role="tabpanel" id={prefix + 'panel-individual'} aria-labelledby={prefix + 'individual'} hidden />}
      <Box role="tabpanel" id={prefix + 'panel-' + workSection} aria-labelledby={prefix + workSection} hidden={!workActive}>
        {(hasVisited('rules') || hasVisited('individual')) &&
          <WorkSettingsEditor key={org} org={org} section={workSection} onStaffLoaded={onStaffLoaded}
            ruleDate={ruleDate} targetStaff={targetStaff} />}
      </Box>
    </>}
    {canPayroll && <Box role="tabpanel" id={prefix + 'panel-payroll'} aria-labelledby={prefix + 'payroll'} hidden={active !== 'payroll'}>
      {hasVisited('payroll') && <PayrollSettingsPage {...payrollTarget} inSettings />}
    </Box>}
  </Stack>;
}

export function AttendanceSettingsWorkspace({ initialPane, payrollTarget }: {
  initialPane?: Pane; payrollTarget?: PayrollTarget;
}) {
  const a = useAttendancePermission();
  const { currentOrg } = useWorkspace();
  const params = useSearchParams();
  if (!currentOrg) return null;
  const requested = params.get('settingsPane');
  const fromUrl = (['office', 'rules', 'individual', 'payroll'] as const).find(id => id === requested);
  const ruleDateKey = params.has('ruleDate') ? 'ruleDate' : 'day';
  const date = params.getAll(ruleDateKey).length === 1 ? params.get(ruleDateKey) : null;
  const ruleDate = z.iso.date().safeParse(date).success && date ? date : undefined;
  const id = params.getAll('staff').length === 1 ? params.get('staff') : null;
  const targetStaff = z.uuid().safeParse(id).success && id ? id : params.has('staff') ? 'invalid' : undefined;
  const paths = attendanceNavigation(a).paths;
  const workBack = params.get('fromWork') === 'work' && paths.has(destinations.work) ? sourceReturnHref(params) : null;
  const salaryBack = params.getAll('payrollMonth').length === 1 && validMonth(params.get('payrollMonth') ?? undefined)
    && paths.has(destinations.payroll) ? payrollHref(payrollLocation(params)) : null;
  const back = workBack || ((fromUrl ?? initialPane) !== 'payroll' ? salaryBack : null);
  return <PageLayout><PageBody maxWidth="md">
    <PageHeader title="勤怠・給与設定" description={currentOrg.name} actions={back ?
      <AppButton variant="text" href={back}>{workBack ? '勤務実績に戻る' : '給与管理に戻る'}</AppButton> : undefined} />
    <AttendanceSettingsPanels key={currentOrg.id} org={currentOrg.id} owner={a.owner}
      canWork={a.work_settings} canPayroll={a.payroll_manage || a.any_payroll_manage}
      initialPane={fromUrl ?? initialPane} payrollTarget={payrollTarget} persistChoice ruleDate={ruleDate} targetStaff={targetStaff} />
  </PageBody></PageLayout>;
}
