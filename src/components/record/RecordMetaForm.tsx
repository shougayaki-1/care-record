'use client';

import AccessTimeIcon from '@mui/icons-material/AccessTime';
import CalendarTodayIcon from '@mui/icons-material/CalendarToday';

import { DateTimeField, MultiSelectField, UnitAdornment } from '@/components/ui';
import { Box, Button, MenuItem, Stack, TextField, Typography } from '@/components/ui/mui';
import { getRecordDateErrors } from '@/hooks/recordForm/recordFieldValidation';
import type { ActualStaffInput, HelperProfile, ServiceTypeOption, StaffRoleOption, TravelExpense } from '@/hooks/useRecordForm';

type RecordMetaFormProps = {
  actualServiceTypeId: string;
  serviceTypes: ServiceTypeOption[];
  unresolvedHelperNames: string[];
  staffNamesById: ReadonlyMap<string, string>;
  selectableStaffs: HelperProfile[];
  actualStaffs: ActualStaffInput[];
  staffRoles: StaffRoleOption[];
  startDateTime: string;
  endDateTime: string;
  serviceTime: string;
  travelTime: string;
  travelExpenses: Record<string, TravelExpense>;
  applyDefaultTravelCosts: boolean;
  errors: Record<string, string>;
  aiFilledFields: Set<string>;
  disabled: boolean;
  onServiceTypeChange: (value: string) => void;
  onStaffChange: (value: string[]) => void;
  onConfirmStaff: () => void;
  onActualStaffsChange: (value: ActualStaffInput[] | ((previous: ActualStaffInput[]) => ActualStaffInput[])) => void;
  onStartChange: (value: string) => void;
  onEndChange: (value: string) => void;
  onServiceTimeChange: (value: string) => void;
  onTravelTimeChange: (value: string) => void;
  onTravelExpenseChange: (staffId: string, expense: TravelExpense) => void;
};

// Match the ordinary collapsible whitespace in the displayed option text.
// Keep the original name for the existing search and record data.
const displayedNameKey = (name: string) => name.replace(/[ \t\n\r\f]+/g, ' ').replace(/^ | $/g, '');

function staffLabel(name: string, id: string, sameNameIds: readonly string[]) {
  if (sameNameIds.length < 2) return name;
  const shortId = id.slice(-8);
  // Use a longer label when an abbreviated ID still collides.
  const uniqueSuffix = !sameNameIds.some(other => other !== id && other.slice(-8) === shortId);
  return `${name}（職員ID: ${uniqueSuffix ? shortId : id}）`;
}

export function RecordMetaForm(props: RecordMetaFormProps) {
  const {
    actualServiceTypeId, serviceTypes, unresolvedHelperNames, staffNamesById, selectableStaffs, actualStaffs,
    staffRoles, startDateTime, endDateTime, serviceTime, travelTime,
    travelExpenses, applyDefaultTravelCosts, errors,
    aiFilledFields, disabled, onServiceTypeChange, onStaffChange, onConfirmStaff, onActualStaffsChange,
    onStartChange, onEndChange, onServiceTimeChange, onTravelTimeChange, onTravelExpenseChange,
  } = props;
  // Clear a displayed error as soon as its input (or the paired date) is corrected.
  const dateErrors = errors.startDateTime || errors.endDateTime ? getRecordDateErrors(startDateTime, endDateTime) : {};
  const startError = errors.startDateTime ? dateErrors.startDateTime : undefined;
  const endError = errors.endDateTime ? dateErrors.endDateTime : undefined;
  const selectedIds = actualStaffs.map(staff => staff.staff_id);
  const needsConfirmation = !disabled && selectedIds.length > 0 && unresolvedHelperNames.length > 0;
  const selectionError = errors.helpers && !needsConfirmation;
  const confirmationError = errors.helpers && needsConfirmation;
  // Retain already linked, unavailable staff as display values. They are not
  // offered as new choices once removed. Only the authorized roster adds IDs.
  const optionIds = Array.from(new Set([...selectableStaffs.map(staff => staff.id), ...selectedIds]));
  const getStaffName = (id: string) => staffNamesById.get(id) ?? '名簿で確認できない担当スタッフ';
  const idsByName = new Map<string, string[]>();
  const idsByDisplayedName = new Map<string, string[]>();
  for (const id of optionIds) {
    const name = getStaffName(id);
    for (const [groups, key] of [[idsByName, name], [idsByDisplayedName, displayedNameKey(name)]] as const) {
      const group = groups.get(key);
      if (group) group.push(id);
      else groups.set(key, [id]);
    }
  }
  const getStaffSearchLabel = (id: string) => {
    const name = getStaffName(id);
    return staffLabel(name, id, idsByName.get(name) ?? []);
  };
  const getStaffLabel = (id: string) => {
    const name = getStaffName(id);
    return staffLabel(name, id, idsByDisplayedName.get(displayedNameKey(name)) ?? []);
  };

  return (
    <Box sx={{ p: { xs: 2, sm: 4 }, borderRadius: 1, bgcolor: 'background.paper' }}>
      <Stack spacing={3}>
        <Box sx={{ p: 1, mx: -1, borderRadius: 1 }}>
          <Typography variant="subtitle2" color="text.secondary" fontWeight="bold" gutterBottom>実績サービス種別</Typography>
          <TextField select fullWidth label="実績サービス種別" value={actualServiceTypeId} onChange={(event) => onServiceTypeChange(event.target.value)} disabled={disabled} helperText="予定と異なる場合は実際に提供したサービス種別を選択してください">
            <MenuItem value="">未設定</MenuItem>
            {serviceTypes.map((serviceType) => <MenuItem key={serviceType.id} value={serviceType.id}>{serviceType.name}</MenuItem>)}
          </TextField>
        </Box>

        <Box data-record-invalid={selectionError ? '担当スタッフ' : undefined} tabIndex={selectionError ? -1 : undefined} sx={{ bgcolor: aiFilledFields.has('_helpers') ? 'background.aiHighlight' : 'transparent', p: 1, mx: -1, borderRadius: 1 }}>
          {aiFilledFields.has('_helpers') && <Typography variant="caption" color="text.secondary" display="block">AI入力済み・要確認</Typography>}
          <Box sx={{
            // Keep the accessible label in normal flow above wrapped staff names.
            '& .MuiInputLabel-root': {
              position: 'static', transform: 'none', maxWidth: '100%', whiteSpace: 'normal',
              typography: 'subtitle2', fontWeight: 'bold', mb: 0.5, pointerEvents: 'auto',
            },
            '& .MuiInputLabel-asterisk': { color: 'error.main' },
            '& .MuiOutlinedInput-notchedOutline legend': { maxWidth: 0 },
            '& .MuiChip-root': { height: 'auto', minHeight: 32 },
            '& .MuiChip-label': { whiteSpace: 'normal', overflowWrap: 'anywhere', py: 0.5 },
          }}>
            <MultiSelectField required label="担当スタッフ" options={optionIds} value={selectedIds}
              onChange={onStaffChange} getOptionLabel={getStaffSearchLabel} getOptionDisplayLabel={getStaffLabel}
              getOptionValue={(id) => id} error={!!errors.helpers} helperText={errors.helpers}
              placeholder="スタッフ名簿から選択" disabled={disabled} />
          </Box>
          {unresolvedHelperNames.length > 0 && (
            <Box mt={1}>
              <Typography data-record-invalid={confirmationError ? '担当スタッフの氏名確認' : undefined} tabIndex={confirmationError ? -1 : undefined} variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                未確認の氏名（職員ID未確定）：{unresolvedHelperNames.join('、')}
              </Typography>
              {needsConfirmation && (
                <>
                  <Typography variant="caption" display="block" color="text.secondary">
                    確定すると未確認の氏名は記録に使われません。
                  </Typography>
                  <Button size="small" onClick={onConfirmStaff}>選択した担当スタッフで確定</Button>
                </>
              )}
            </Box>
          )}
          {actualStaffs.length > 0 && (
            <Stack spacing={1.5} mt={2}>
              {actualStaffs.map((actualStaff) => {
                return (
                  <Stack key={actualStaff.staff_id} direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }}>
                    <Typography variant="body2" sx={{ minWidth: 140, fontWeight: 'bold' }}>{getStaffLabel(actualStaff.staff_id)}</Typography>
                    <TextField select size="small" fullWidth label="実績役割" value={actualStaff.staff_role_id ?? ''} onChange={(event) => onActualStaffsChange((previous) => previous.map((item) => item.staff_id === actualStaff.staff_id ? { ...item, staff_role_id: event.target.value || null } : item))} disabled={disabled}>
                      <MenuItem value="">未設定</MenuItem>
                      {staffRoles.map((role) => <MenuItem key={role.id} value={role.id}>{role.name}</MenuItem>)}
                    </TextField>
                  </Stack>
                );
              })}
            </Stack>
          )}
        </Box>

        <Box sx={{ bgcolor: aiFilledFields.has('startDateTime') || aiFilledFields.has('endDateTime') ? 'background.aiHighlight' : 'transparent', p: 1, mx: -1, borderRadius: 1 }}>
          {(aiFilledFields.has('startDateTime') || aiFilledFields.has('endDateTime')) && <Typography variant="caption" color="text.secondary" display="block">AI入力済み・要確認</Typography>}
          <Typography variant="subtitle2" color="text.secondary" fontWeight="bold" gutterBottom display="flex" alignItems="center" gap={0.5}><CalendarTodayIcon fontSize="small" /> サービス日時</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ xs: 'stretch', sm: 'center' }}>
            <DateTimeField data-record-invalid={startError ? '開始日時' : undefined} error={Boolean(startError)} helperText={startError} label="開始日時" value={startDateTime} onChange={(event) => onStartChange(event.target.value)} disabled={disabled} />
            <Typography color="text.secondary" sx={{ display: { xs: 'none', sm: 'block' } }}>～</Typography>
            <DateTimeField data-record-invalid={endError ? '終了日時' : undefined} error={Boolean(endError)} helperText={endError} label="終了日時" value={endDateTime} onChange={(event) => onEndChange(event.target.value)} disabled={disabled} />
          </Stack>
        </Box>

        <Box sx={{ bgcolor: aiFilledFields.has('serviceTime') ? 'background.aiHighlight' : 'transparent', p: 1, mx: -1, borderRadius: 1 }}>
          {aiFilledFields.has('serviceTime') && <Typography variant="caption" color="text.secondary" display="block">AI入力済み・要確認</Typography>}
          <Typography variant="subtitle2" color="text.secondary" fontWeight="bold" gutterBottom display="flex" alignItems="center" gap={0.5}><AccessTimeIcon fontSize="small" /> 提供時間 <Typography component="span" color="error">*</Typography></Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField data-record-invalid={errors.serviceTime ? 'サービス提供時間' : undefined} tabIndex={errors.serviceTime ? -1 : undefined} helperText={errors.serviceTime} label="サービス提供" type="number" fullWidth value={serviceTime} onChange={(event) => onServiceTimeChange(event.target.value)} onWheel={(event) => (event.target as HTMLElement).blur()} error={!!errors.serviceTime} disabled={disabled} slotProps={{ input: { endAdornment: <UnitAdornment>時間</UnitAdornment> }, htmlInput: { inputMode: 'decimal', step: '0.5' } }} />
            <TextField label="移動" type="number" fullWidth value={travelTime} onChange={(event) => onTravelTimeChange(event.target.value)} onWheel={(event) => (event.target as HTMLElement).blur()} disabled={disabled} slotProps={{ input: { endAdornment: <UnitAdornment>時間</UnitAdornment> }, htmlInput: { inputMode: 'decimal', step: '0.5' } }} />
          </Stack>
        </Box>

        <Box>
          <Typography variant="subtitle2" color="text.secondary" fontWeight="bold" gutterBottom>スタッフ別の交通費（精算額）</Typography>
          <Typography variant="caption" color="text.secondary" display="block" mb={1}>1訪問あたりの往復額です。いつもと違う日は金額を変更してください。</Typography>
          <Stack spacing={1.5}>
            {actualStaffs.map((actualStaff, index) => {
              const staff = selectableStaffs.find((helper) => helper.id === actualStaff.staff_id);
              const expense = travelExpenses[actualStaff.staff_id] ?? { method: 'car', amountYen: applyDefaultTravelCosts && staff?.defaultTravelCostYen != null ? String(staff.defaultTravelCostYen) : '' };
              return <Stack key={actualStaff.staff_id} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'stretch', sm: 'center' }}>
                <Typography variant="body2" sx={{ minWidth: 120, fontWeight: 'bold' }}>{getStaffLabel(actualStaff.staff_id)}</Typography>
                <TextField select size="small" label="移動手段" value={expense.method} onChange={(event) => { const method = event.target.value as TravelExpense['method']; onTravelExpenseChange(actualStaff.staff_id, { method, amountYen: method === 'none' ? '0' : method === 'car' ? (staff?.defaultTravelCostYen == null ? '' : String(staff.defaultTravelCostYen)) : '' }); }} disabled={disabled} sx={{ minWidth: 150 }}>
                  <MenuItem value="car">車</MenuItem><MenuItem value="public_transport">公共交通機関</MenuItem><MenuItem value="other">その他</MenuItem><MenuItem value="none">交通費なし</MenuItem>
                </TextField>
                <TextField data-record-invalid={errors[`travel_${actualStaff.staff_id}`] ? `交通費（${index + 1}人目）` : undefined} tabIndex={errors[`travel_${actualStaff.staff_id}`] ? -1 : undefined} size="small" type="number" label="精算額" value={expense.amountYen} onChange={(event) => onTravelExpenseChange(actualStaff.staff_id, { ...expense, amountYen: event.target.value })} disabled={disabled || expense.method === 'none'} error={Boolean(errors[`travel_${actualStaff.staff_id}`])} helperText={errors[`travel_${actualStaff.staff_id}`]} slotProps={{ input: { endAdornment: <UnitAdornment>円</UnitAdornment> }, htmlInput: { inputMode: 'numeric', step: 1, min: 0, max: 100000 } }} />
              </Stack>;
            })}
          </Stack>
        </Box>
      </Stack>
    </Box>
  );
}
