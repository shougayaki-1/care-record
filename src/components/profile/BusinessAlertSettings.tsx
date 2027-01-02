'use client';
import { useEffect, useId, useState } from 'react';
import { Alert, Box, CircularProgress, Stack, Typography } from '@/components/ui/mui';
import { AppButton, CheckboxGroupField, PageSection, RadioGroupField, SwitchField } from '@/components/ui';
import { getBusinessAlertPreferences, setBusinessAlertPreferences } from '@/app/actions/mcpBusinessAlerts';
import { BusinessAlertMcpCandidate } from './BusinessAlertMcpCandidate';
import { inspectAlertCandidate } from '@/features/mcp/settingsCandidate';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

const categories = [{ value: 'pending_reports', label: '未承認の記録' }, { value: 'unassigned_shifts', label: '未割当のシフト' }] as const;
const frequencies = [{ value: 'daily', label: '毎日' }, { value: 'weekly', label: '毎週' }] as const;
type Preferences = Awaited<ReturnType<typeof readPreferences>>;

async function readPreferences(org: string) { return readActionResult(getBusinessAlertPreferences(org)); }
export function BusinessAlertSettings({ organizationId, organizationName }: { organizationId: string; organizationName: string }) {
  return <Settings key={organizationId} organizationId={organizationId} organizationName={organizationName} />;
}
function Settings({ organizationId, organizationName }: { organizationId: string; organizationName: string }) {
  const receiptStatusId = useId();
  const [value, setValue] = useState<Preferences | null>(null);
  const [savedValue, setSavedValue] = useState<Preferences | null>(null);
  const [loadFailure, setLoadFailure] = useState<{ cause: unknown } | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveFailure, setSaveFailure] = useState<{ message: string; needsRecovery: boolean } | null>(null);
  const [success, setSuccess] = useState(false);
  const [saving, setSaving] = useState(false);
  const [candidateAdopted, setCandidateAdopted] = useState(false);
  const [candidateSaveFailed, setCandidateSaveFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void readPreferences(organizationId).then(result => {
      if (!active) return;
      setValue(result);
      setSavedValue(result);
      setCandidateAdopted(false);setCandidateSaveFailed(false);
    })
      .catch(cause => { if (active) setLoadFailure({ cause }); });
    return () => { active = false; };
  }, [organizationId, loadAttempt]);
  function retryLoad() {
    setLoadFailure(null);setValue(null);setSavedValue(null);setSaveFailure(null);setSuccess(false);
    setLoadAttempt(attempt => attempt + 1);
  }
  const categoriesMissing = value !== null && value.enabled && !value.pending_reports && !value.unassigned_shifts;
  const receiptChangePending = value !== null && savedValue !== null && value.enabled !== savedValue.enabled;
  const detailChangesPending = value !== null && savedValue !== null
    && (value.frequency !== savedValue.frequency
      || value.pending_reports !== savedValue.pending_reports
      || value.unassigned_shifts !== savedValue.unassigned_shifts);
  const hasChanges = receiptChangePending || detailChangesPending;
  const detailsStatus = detailChangesPending
    ? (saving ? '通知頻度・内容の変更を保存中です。' : '通知頻度・内容の変更は未保存です。')
    : null;
  function update(next: Preferences) {
    if (saving || candidateSaveFailed) return;
    setValue(next);
    setSaveFailure(null);
    setSuccess(false);
  }
  async function save() {
    if (!value || !hasChanges || saving || categoriesMissing || candidateSaveFailed) return;
    setSaveFailure(null); setSuccess(false); setSaving(true);
    try {
      const saved = await readActionResult(candidateAdopted && savedValue
        ? setBusinessAlertPreferences(organizationId, value, savedValue)
        : setBusinessAlertPreferences(organizationId, value));
      setValue(saved);
      setSavedValue(saved);
      setCandidateAdopted(false);
      setSuccess(true);
    }
    catch (err) {
      setSaveFailure({ message: getActionErrorMessage(err), needsRecovery: needsActionRecovery(err) });
      if(candidateAdopted)setCandidateSaveFailed(true);
    }
    finally { setSaving(false); }
  }
  return <PageSection component="section" aria-label="業務通知の設定"><Stack spacing={2}>
    <Typography component="h2" variant="h6">業務通知の設定</Typography>
    <Typography>事業所: {organizationName}。あなたのアプリ内通知に、権限のある確認待ちだけを届けます。個別の利用者名や記録本文は通知に含みません。</Typography>
    {saveFailure && (
      <Alert severity="error" action={saveFailure.needsRecovery ? <RecoveryLogoutButton /> : undefined}>
        {saveFailure.message}
        {saveFailure.needsRecovery && <Typography variant="body2">再ログインすると、保存前の変更は引き継がれません。</Typography>}
      </Alert>
    )}
    {success && <Alert severity="success">通知設定を保存しました。</Alert>}
    {!value ? (
      loadFailure === null ? <CircularProgress aria-label="通知設定を読み込み中" /> : (
        <Alert severity="error" action={needsActionRecovery(loadFailure.cause)
          ? <RecoveryLogoutButton />
          : <AppButton intent="secondary" size="small" onClick={retryLoad}>通知設定を再取得</AppButton>}>
          {getActionErrorMessage(loadFailure.cause)}
        </Alert>
      )
    ) : <>
      {savedValue&&<BusinessAlertMcpCandidate organizationId={organizationId} current={savedValue} disabled={saving||hasChanges||candidateSaveFailed} onAdopt={raw=>{
        if(saving||hasChanges)throw Error('現在の設定を確認してください。');
        const plan=inspectAlertCandidate(raw,organizationId,savedValue);
        update(plan.desired);setCandidateAdopted(true);
      }}/>}
      <Box>
        <SwitchField label="業務通知を受け取る" checked={value.enabled} disabled={saving||candidateSaveFailed}
          slotProps={{ input: { 'aria-describedby': savedValue ? receiptStatusId : undefined } }}
          onChange={event => update({ ...value, enabled: event.target.checked })} />
        {savedValue && <Typography id={receiptStatusId} role="status" variant="body2" color="text.secondary">
          最後に確認した受け取り設定：{savedValue.enabled ? '受け取る' : '受け取らない'}
          {receiptChangePending && <Box component="span" sx={{ display: 'block' }}>
            {saving ? '受け取り設定の変更を保存中です。' : value.enabled
              ? categoriesMissing
                ? '受け取るには、通知する内容を選んでから「通知設定を保存」を押してください。'
                : '受け取るには「通知設定を保存」を押してください。'
              : '停止するには「通知設定を保存」を押してください。'}
          </Box>}
        </Typography>}
      </Box>
      <RadioGroupField label="通知頻度" options={frequencies} value={value.frequency} disabled={saving||candidateSaveFailed} onChange={frequency => update({ ...value, frequency: frequency === 'weekly' ? 'weekly' : 'daily' })} getOptionLabel={option => option.label} getOptionValue={option => option.value} />
      <CheckboxGroupField label="通知する内容" options={categories} value={categories.filter(option => value[option.value]).map(option => option.value)} disabled={saving||candidateSaveFailed} error={categoriesMissing} helperText={categoriesMissing ? "通知する内容を1つ以上選んでください。" : undefined} onChange={selected => update({ ...value, pending_reports: selected.includes('pending_reports'), unassigned_shifts: selected.includes('unassigned_shifts') })} getOptionLabel={option => option.label} getOptionValue={option => option.value} row={false} />
      <Typography variant="body2">未承認の記録は記録承認権限、未割当は事業所全体のシフト閲覧権限が必要です。配信は事業所の運用設定にも依存します。</Typography>
      <Box>
        <AppButton onClick={() => void save()} loading={saving} disabled={!hasChanges || categoriesMissing || candidateSaveFailed}>通知設定を保存</AppButton>
        {candidateSaveFailed&&<AppButton intent="secondary" variant="text" onClick={retryLoad}>現在の通知設定を再取得</AppButton>}
        <Typography component="div" aria-live="polite" variant="body2" color="text.secondary" sx={{ mt: detailsStatus ? 1 : 0 }}>
          {detailsStatus}
        </Typography>
        {!hasChanges && !success && !saveFailure && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>変更はありません。</Typography>}
      </Box>
    </>}
  </Stack></PageSection>;
}
