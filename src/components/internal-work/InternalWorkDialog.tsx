'use client';

import { needsActionRecovery, readActionResult } from '@/utils/actionResult';


import { commitRecordChange } from '@/utils/recordFeedUpdates';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Autocomplete, Stack, Typography } from '@/components/ui/mui';
import SaveIcon from '@mui/icons-material/Save';
import { AppButton, AppTextField, DateTimeField, NumberField, RecordFormDialog, SectionCard, SelectField, UnitAdornment } from '@/components/ui';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { useAsyncRecordAction } from '@/hooks/useAsyncRecordAction';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { saveInternalWork } from '@/app/actions/internalWork';
import type { InternalWorkStaffOption } from '@/app/actions/internalWork';
import { distinctLabel } from '@/features/attendance/settings';
import { parseInternalWorkPrefill, type InternalWorkPrefill } from '../../../supabase/functions/_shared/internal-work-prefill';

export const internalWorkTypes = [
  { value: 'meeting', label: '会議' },
  { value: 'training', label: '研修' },
  { value: 'office', label: '事務作業' },
  { value: 'recording', label: '記録作成' },
  { value: 'other', label: 'その他' },
];

function formatDatetimeLocal(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function InternalWorkDialog({
  open,
  organizationId,
  staffOptions,
  onClose,
  onSaved,
  mcpPrefill = false,
}: {
  open: boolean;
  organizationId: string;
  staffOptions: InternalWorkStaffOption[];
  onClose: () => void;
  onSaved?: (receipt?:{organizationId:string;staffId:string;requestId:string;recordId:string;scope:'own'|'admin'}) => void | Promise<void>;
  mcpPrefill?: boolean;
}) {
  const { pending: saving, error, errorCause, run, isRunning, attemptKey, finishAttempt } = useAsyncRecordAction(organizationId);
  const confirm = useConfirm();
  const [attempted, setAttempted] = useState(false);
  const now = useMemo(() => new Date(), []);
  const initialDates = useRef({ start: formatDatetimeLocal(now), end: formatDatetimeLocal(new Date(now.getTime() + 60 * 60 * 1000)) });
  const [title, setTitle] = useState('会議');
  const [workType, setWorkType] = useState('meeting');
  const initialStaffId = useRef('');
  const [staffId, setStaffId] = useState('');
  const [staffSearchDirty, setStaffSearchDirty] = useState(false);
  const [startAt, setStartAt] = useState(() => formatDatetimeLocal(now));
  const [endAt, setEndAt] = useState(() => formatDatetimeLocal(new Date(now.getTime() + 60 * 60 * 1000)));
  const [workHours, setWorkHours] = useState('1');
  const [note, setNote] = useState('');
  const [candidateText, setCandidateText]=useState('');
  const [candidate, setCandidate]=useState<InternalWorkPrefill|null>(null);
  const [candidateMessage,setCandidateMessage]=useState('');
  const [prefillReady,setPrefillReady]=useState(!mcpPrefill);
  const isDirty=()=>title!=='会議'||workType!=='meeting'||(staffId!==initialStaffId.current&&Boolean(staffId))||
    staffSearchDirty||note!==''||workHours!=='1'||startAt!==initialDates.current.start||endAt!==initialDates.current.end;
  const canPrefill=!saving&&!attempted;
  async function pasteCandidate(){
    if(!canPrefill||candidateText.trim()||isRunning()||isDirty())return;
    try{
      const value=await navigator.clipboard.readText();
      if(value.length>4096)throw Error('size');
      setCandidateText(current=>current.trim()?current:value);setCandidate(null);setCandidateMessage('入力欄の内容を確認し、候補を確認してください。');
    }catch{setCandidateMessage('入力欄をタップし、端末の貼り付け操作を使ってください。');}
  }
  function parseCandidate(){
    setCandidate(null);
    if(!canPrefill||isRunning()||isDirty()){setCandidateMessage('現在の入力を保持します。新規入力として開き直してください。');return;}
    try{
      if(candidateText.length>4096)throw Error('size');
      const parsed=parseInternalWorkPrefill(JSON.parse(candidateText));
      if(!parsed||parsed.organization_id!==organizationId.toLowerCase()||
        !staffOptions.some(s=>s.id.toLowerCase()===parsed.staff_id))throw Error('unavailable');
      setCandidate(parsed);setCandidateMessage('');
    }catch{setCandidateMessage('候補の形式・事業所・対象職員を確認してください。');}
  }
  function applyCandidate(){
    if(!canPrefill||isRunning()||isDirty()||!candidate||candidate.organization_id!==organizationId.toLowerCase()||
      !staffOptions.some(s=>s.id.toLowerCase()===candidate.staff_id)){setCandidateMessage('現在の入力や対象が変わりました。候補を再確認してください。');return;}
    const localStart=formatDatetimeLocal(new Date(candidate.start_at)),localEnd=formatDatetimeLocal(new Date(candidate.end_at));
    const staffOption=staffOptions.find(s=>s.id.toLowerCase()===candidate.staff_id);
    if(!staffOption||Date.parse(localStart)!==Date.parse(candidate.start_at)||Date.parse(localEnd)!==Date.parse(candidate.end_at)){
      setCandidateMessage('日時をこの端末で正確に反映できません。対象と日時を手入力してください。');return;
    }
    finishAttempt(`internal-work:${organizationId}`);
    setTitle(candidate.title);setWorkType(candidate.work_type);setStaffId(staffOption.id);setStaffSearchDirty(false);
    setStartAt(localStart);setEndAt(localEnd);
    setWorkHours(String(candidate.work_hours));setNote(candidate.note);
    setPrefillReady(true);setCandidate(null);setCandidateText('');setCandidateMessage('入力に反映しました。まだ保存されていません。日時・担当・内勤時間を確認し、必要なら保存してください。');
  }

  const selectedStaff = staffId ? staffOptions.find(staff => staff.id === staffId) : staffOptions[0];
  // Pin the default on opening (or when options first arrive) so a changing
  // roster cannot silently replace the selected person during entry/retry.
  useEffect(() => {
    if (!open || staffId || !staffOptions[0]) return;
    initialStaffId.current = staffOptions[0].id;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Pin the first available option for this input session.
    setStaffId(staffOptions[0].id);
  }, [open, staffId, staffOptions]);
  const validDates = Number.isFinite(new Date(startAt).getTime()) && Number.isFinite(new Date(endAt).getTime()) && new Date(endAt) > new Date(startAt);
  const errors = {
    title: !title.trim() || title.trim().length > 100 ? '件名を1〜100文字で入力してください' : '',
    dates: validDates ? '' : '終了日時は開始日時より後にしてください',
    hours: !workHours.trim() || !Number.isFinite(Number(workHours)) || Number(workHours) <= 0 || Number(workHours) > 24 ? '内勤時間を0より大きく24以下で入力してください' : '',
    staff: !selectedStaff || staffSearchDirty ? '候補から担当スタッフを選択してください' : '',
  };
  const changeInput = (setValue: (value: string) => void, value: string) => {
    finishAttempt(`internal-work:${organizationId}`);
    setValue(value);
  };
  const resetForm = () => {
    finishAttempt(`internal-work:${organizationId}`);
    const next = new Date();
    initialDates.current = { start: formatDatetimeLocal(next), end: formatDatetimeLocal(new Date(next.getTime() + 60 * 60 * 1000)) };
    initialStaffId.current = '';
    setTitle('会議'); setWorkType('meeting'); setStaffId(''); setStaffSearchDirty(false); setWorkHours('1'); setNote('');
    setStartAt(initialDates.current.start); setEndAt(initialDates.current.end);
    setAttempted(false);
    setCandidate(null);setCandidateText('');setCandidateMessage('');setPrefillReady(!mcpPrefill);
  };
  const handleClose = async () => {
    if (isRunning()) return;
    const changed = title !== '会議' || workType !== 'meeting' || staffId !== initialStaffId.current || staffSearchDirty || note !== '' || workHours !== '1' || startAt !== initialDates.current.start || endAt !== initialDates.current.end;
    if (changed) {
      const outcome = await run(async () => {}, {
        confirm: () => confirm({ title: '保存されていない変更があります', message: '入力内容が保存されていません。保存せず閉じますか？', confirmText: '保存せず閉じる', confirmColor: 'warning' }),
        errorMessage: '画面を閉じられませんでした。入力内容は保持しています。',
      });
      if (!outcome.ok) return;
    }
    resetForm();
    onClose();
  };

  const handleSave = async () => {
    if(!prefillReady)return;
    setAttempted(true);
    if (Object.values(errors).some(Boolean)) return;
    const result = await run(async (isCurrent) => {
      const payload = {
        organizationId,
        staffId: selectedStaff?.id ?? null,
        title,
        workType,
        startAt: new Date(startAt).toISOString(),
        endAt: new Date(endAt).toISOString(),
        workHours: Number(workHours),
        note,
      };
      const idempotencyKey = attemptKey(`internal-work:${organizationId}`, payload);
      const saved=await commitRecordChange(organizationId, () => readActionResult(saveInternalWork({ ...payload, idempotencyKey })));
      if (isCurrent()) {
        try { await onSaved?.(mcpPrefill&&payload.staffId&&(saved.receiptScope==='own'||saved.receiptScope==='admin')?{organizationId,staffId:payload.staffId,requestId:idempotencyKey,recordId:saved.id,scope:saved.receiptScope}:undefined); } catch (error) { console.error('Saved internal work callback failed', error); }
      }
    }, { successMessage: '内勤実績を保存しました', errorMessage: '保存に失敗しました。入力内容は保持しています。もう一度保存してください。' });
    if (!result.ok) return;
    // A subsequent entry starts clean; failures keep every field for retry.
    resetForm();
    onClose();
  };

  return (
    <RecordFormDialog
      open={open}
      onClose={() => void handleClose()}
      title="内勤を記録"
      loading={saving}
      actions={<>
        <AppButton intent="secondary" variant="text" size="small" onClick={() => void handleClose()} disabled={saving}>キャンセル</AppButton>
        <AppButton size="small" startIcon={<SaveIcon />} onClick={handleSave} loading={saving} disabled={staffOptions.length === 0||!prefillReady}>保存</AppButton>
      </>}
    >
      {mcpPrefill && <SectionCard>
        <Stack spacing={1}>
          <Typography component="h3" variant="subtitle2">AI入力候補の確認</Typography>
          <AppTextField multiline minRows={2} label="入力候補JSON" value={candidateText}
            disabled={!canPrefill} onChange={e=>{setCandidateText(e.target.value);setCandidate(null);setCandidateMessage('');}}/>
          {!candidateText.trim()&&<AppButton variant="text" disabled={!canPrefill} onClick={()=>void pasteCandidate()}>コピーした候補を貼り付け</AppButton>}
          <AppButton disabled={!canPrefill||!candidateText.trim()} onClick={parseCandidate} variant="outlined">候補を確認</AppButton>
          {candidate && <Stack spacing={0.5}>
            <Typography>担当：{staffOptions.find(s=>s.id.toLowerCase()===candidate.staff_id)?.name}</Typography>
            <Typography>件名：{candidate.title}　区分：{internalWorkTypes.find(t=>t.value===candidate.work_type)?.label}</Typography>
            <Typography>開始・終了：{candidate.start_at} 〜 {candidate.end_at}</Typography>
            <Typography>内勤時間：{candidate.work_hours}時間</Typography>
            {candidate.note&&<Typography>備考：{candidate.note}</Typography>}
            <AppButton disabled={!canPrefill} onClick={applyCandidate}>この候補を入力に反映する</AppButton>
          </Stack>}
          {!prefillReady&&<AppButton variant="text" onClick={()=>{setPrefillReady(true);setCandidate(null);setCandidateText('');setCandidateMessage('候補を使わず手入力します。');}} disabled={saving}>候補を使わず手入力</AppButton>}
          {candidateMessage&&<Typography role="status">{candidateMessage}</Typography>}
        </Stack>
      </SectionCard>}
      {error && <Alert severity="error" action={needsActionRecovery(errorCause) ? <RecoveryLogoutButton /> : undefined}>{error}</Alert>}
      <SectionCard>
        <Typography component="h3" variant="subtitle2" color="text.secondary" fontWeight="bold" gutterBottom>基本情報</Typography>
        <Stack spacing={3}>
          {staffOptions.length === 1 && selectedStaff && !staffSearchDirty ? (
            <Stack spacing={0.5}>
              <Typography variant="body2" color="text.secondary">担当スタッフ</Typography>
              <Typography>{selectedStaff.name}</Typography>
            </Stack>
          ) : (
            <Autocomplete disablePortal
              options={staffOptions} value={staffSearchDirty ? null : selectedStaff ?? null} disabled={saving || !staffOptions.length}
              clearOnBlur={false} disableClearable={Boolean(selectedStaff) && !staffSearchDirty} getOptionKey={staff => staff.id} isOptionEqualToValue={(a, b) => a.id === b.id}
              getOptionLabel={staff => distinctLabel(staff, staffOptions)}
              onInputChange={(_, _value, reason) => {
                if (reason === 'input') setStaffSearchDirty(true);
              }}
              onChange={(_, value) => {
                const nextStaffId = value?.id ?? '';
                // Searching and reselecting the same effective staff must not
                // discard the idempotency key of an ambiguous previous save.
                if (!nextStaffId) {
                  setStaffSearchDirty(true);
                  return;
                }
                if (nextStaffId !== (selectedStaff?.id ?? '')) changeInput(setStaffId, nextStaffId);
                else setStaffId(nextStaffId);
                setStaffSearchDirty(false);
              }}
              renderInput={params => <AppTextField {...params} required label="担当スタッフ"
                error={attempted && Boolean(errors.staff)} helperText={attempted ? errors.staff : undefined} />}
            />
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <AppTextField required label="件名" value={title} onChange={(event) => changeInput(setTitle, event.target.value)} disabled={saving} error={attempted && Boolean(errors.title)} helperText={attempted ? errors.title : undefined} />
            <SelectField label="種別" value={workType} onChange={(value) => changeInput(setWorkType, value)} options={internalWorkTypes} disabled={saving} />
          </Stack>
        </Stack>
      </SectionCard>
      <SectionCard>
        <Typography component="h3" variant="subtitle2" color="text.secondary" fontWeight="bold" gutterBottom>勤務日時・時間</Typography>
        <Stack spacing={3}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <DateTimeField required label="開始日時" value={startAt} onChange={(event) => changeInput(setStartAt, event.target.value)} disabled={saving} error={attempted && Boolean(errors.dates)} />
            <DateTimeField required label="終了日時" value={endAt} onChange={(event) => changeInput(setEndAt, event.target.value)} disabled={saving} error={attempted && Boolean(errors.dates)} helperText={attempted ? errors.dates : undefined} />
          </Stack>
          <NumberField required label="内勤時間" value={workHours} onChange={(event) => changeInput(setWorkHours, event.target.value)} disabled={saving} error={attempted && Boolean(errors.hours)} helperText={attempted ? errors.hours : undefined} slotProps={{ input: { endAdornment: <UnitAdornment>時間</UnitAdornment> }, htmlInput: { min: 0, max: 24, step: '0.25' } }} />
        </Stack>
      </SectionCard>
      <SectionCard>
        <AppTextField label="メモ" value={note} onChange={(event) => changeInput(setNote, event.target.value)} disabled={saving} multiline minRows={2} />
      </SectionCard>
    </RecordFormDialog>
  );
}
