'use client';

import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  Box, Stack, Chip, CircularProgress, Alert, Typography,
  Table, TableBody, TableCell, TableHead, TableRow,
} from '@/components/ui/mui';
import { AppButton, AppDialog, AppTextField, NumberField, SelectField, SwitchField } from '@/components/ui';
import { getLaborPremiumTypes, updateLaborPremiumType, createLaborPremiumType, disableLaborPremiumType } from '@/app/actions/laborPremium';
import type { LaborPremiumType } from '@/utils/laborPremium';

const RULE_PURPOSE_NOTICE = '従来の統計・予実管理で使う設定です。正式な勤務規則の承認や勤怠・給与の確定は行いません。';
const NO_LEGACY_RULES = '従来集計用の割り増し設定はありません。';

type PremiumRow = LaborPremiumType & { display_order: number };

interface EditState {
  name: string;
  ratePercent: string; // shown as %, stored as decimal on save
  calc_method: 'additive' | 'multiplicative';
  night_start_hour: string;
  night_end_hour: string;
  overtime_daily_threshold_hours: string;
  overtime_weekly_threshold_hours: string;
  variable_working_hours_enabled: boolean;
  variable_overtime_period: 'week' | 'month' | '';
  variable_overtime_threshold_hours: string;
}

const defaultEditState = (): EditState => ({
  name: '',
  ratePercent: '25',
  calc_method: 'additive',
  night_start_hour: '22',
  night_end_hour: '5',
  overtime_daily_threshold_hours: '8',
  overtime_weekly_threshold_hours: '40',
  variable_working_hours_enabled: false,
  variable_overtime_period: 'month',
  variable_overtime_threshold_hours: '160',
});

// The stored rate has four decimal places, so its percent form has at most two.
const formatRatePercent = (rate: number) => String(Number((rate * 100).toFixed(2)));
const nullableInput = (value: number | null | undefined) => value == null ? '' : String(value);

function rowToEditState(row: PremiumRow): EditState {
  return {
    name: row.name,
    ratePercent: formatRatePercent(row.rate),
    calc_method: row.calc_method,
    night_start_hour: nullableInput(row.night_start_hour),
    night_end_hour: nullableInput(row.night_end_hour),
    overtime_daily_threshold_hours: nullableInput(row.overtime_daily_threshold_hours),
    overtime_weekly_threshold_hours: nullableInput(row.overtime_weekly_threshold_hours),
    variable_working_hours_enabled: Boolean(row.variable_working_hours_enabled),
    variable_overtime_period: row.variable_overtime_period ?? '',
    variable_overtime_threshold_hours: nullableInput(row.variable_overtime_threshold_hours),
  };
}

function parseEditNumber(input: string, label: string, isClockHour = false): number | null {
  if (input.trim() === '') return null;
  const value = Number(input);
  if (!Number.isFinite(value) || value < 0 || (isClockHour && (!Number.isInteger(value) || value > 23))) {
    throw new Error(`${label}に有効な数値を入力してください。`);
  }
  return value;
}

function buildEditPatch(row: PremiumRow, edited: EditState): Parameters<typeof updateLaborPremiumType>[2] {
  const original = rowToEditState(row);
  const patch: Parameters<typeof updateLaborPremiumType>[2] = {};
  if (edited.name !== original.name) patch.name = edited.name;
  if (edited.calc_method !== original.calc_method) patch.calc_method = edited.calc_method;
  if (edited.ratePercent !== original.ratePercent) {
    const ratePercent = parseEditNumber(edited.ratePercent, '割り増し率');
    if (ratePercent == null) throw new Error('割り増し率を入力してください。');
    // Compare in percent units so reformatting a numeric input does not dirty the rate.
    if (ratePercent !== Number(original.ratePercent)) patch.rate = ratePercent / 100;
  }

  const setNullableNumber = (
    key: 'night_start_hour' | 'night_end_hour' | 'overtime_daily_threshold_hours'
      | 'overtime_weekly_threshold_hours' | 'variable_overtime_threshold_hours',
    label: string,
    isClockHour = false,
  ) => {
    if (edited[key] === original[key]) return;
    const value = parseEditNumber(edited[key], label, isClockHour);
    if (value !== (row[key] ?? null)) patch[key] = value;
  };

  if (row.builtin_type === 'night' || row.builtin_type === 'custom') {
    setNullableNumber('night_start_hour', '深夜開始', true);
    setNullableNumber('night_end_hour', '深夜終了', true);
  }
  if (row.builtin_type === 'overtime') {
    setNullableNumber('overtime_daily_threshold_hours', '日次閾値');
    setNullableNumber('overtime_weekly_threshold_hours', '週次閾値');
    const variableChanged = edited.variable_working_hours_enabled !== original.variable_working_hours_enabled;
    if (variableChanged) patch.variable_working_hours_enabled = edited.variable_working_hours_enabled;
    if (edited.variable_working_hours_enabled) {
      setNullableNumber('variable_overtime_threshold_hours', '期間内の加算対象');
      if (edited.variable_overtime_period !== original.variable_overtime_period) {
        patch.variable_overtime_period = edited.variable_overtime_period || null;
      }
      if (variableChanged || patch.variable_overtime_period !== undefined || patch.variable_overtime_threshold_hours !== undefined) {
        const threshold = parseEditNumber(edited.variable_overtime_threshold_hours, '期間内の加算対象');
        if (!edited.variable_overtime_period || threshold == null) {
          throw new Error('集計期間と期間内の加算対象を入力してください。');
        }
      }
    }
  }
  return patch;
}

export default function LaborPremiumSettings({
  orgId,
  initialLaborPremiumTypes,
}: {
  orgId: string;
  initialLaborPremiumTypes?: LaborPremiumType[];
}) {
  const editPurposeId = useId();
  const addPurposeId = useId();
  const [rows, setRows] = useState<PremiumRow[]>((initialLaborPremiumTypes as PremiumRow[]) ?? []);
  const [loading, setLoading] = useState(initialLaborPremiumTypes === undefined);
  const [error, setError] = useState<string | null>(null);
  const [errorCause, setErrorCause] = useState<unknown>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<{ message: string; cause: unknown } | null>(null);
  const activeDialog = useRef<symbol | null>(null);

  // Edit dialog
  const [editTarget, setEditTarget] = useState<PremiumRow | null>(null);
  const [editState, setEditState] = useState<EditState>(defaultEditState());
  const [editOpen, setEditOpen] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Add dialog
  const [addOpen, setAddOpen] = useState(false);
  const [addState, setAddState] = useState<EditState>(defaultEditState());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setErrorCause(null);
    setLoadFailed(false);
    try {
      const data = await readActionResult(getLaborPremiumTypes(orgId));
      setRows(data as PremiumRow[]);
    } catch (e) {
      setLoadFailed(true);
      setErrorCause(e);
      setError(getActionErrorMessage(e, '取得に失敗しました'));
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    if (initialLaborPremiumTypes !== undefined) return;
    queueMicrotask(() => void load());
  }, [initialLaborPremiumTypes, load]);

  const handleToggleEnabled = async (row: PremiumRow) => {
    try {
      if (row.is_enabled) {
        await readActionResult(disableLaborPremiumType(orgId, row.id));
      } else {
        await readActionResult(updateLaborPremiumType(orgId, row.id, { is_enabled: true }));
      }
      await load();
    } catch (e) {
      setErrorCause(e);
      setError(getActionErrorMessage(e, '更新に失敗しました'));
    }
  };

  const openSaveDialog = () => {
    activeDialog.current = Symbol();
    setSaveError(null);
  };

  const closeSaveDialog = (close: () => void) => {
    activeDialog.current = null;
    setSaveError(null);
    close();
  };

  const showSaveError = (cause: unknown, fallback: string, submittedDialog: symbol | null) => {
    const message = getActionErrorMessage(cause, fallback);
    if (submittedDialog !== null && activeDialog.current === submittedDialog) {
      setSaveError({ message, cause });
    } else {
      // A failure after dismissal still belongs to the list, not to a reopened dialog.
      setErrorCause(cause);
      setError(message);
    }
  };

  const handleEditOpen = (row: PremiumRow) => {
    openSaveDialog();
    setEditTarget(row);
    setEditState(rowToEditState(row));
    setEditError(null);
    setEditOpen(true);
  };

  const handleEditSave = async () => {
    if (!editTarget) return;
    const submittedDialog = activeDialog.current;
    setEditError(null);
    setSaveError(null);
    let patch: Parameters<typeof updateLaborPremiumType>[2];
    try {
      patch = buildEditPatch(editTarget, editState);
    } catch (e) {
      setEditError(e instanceof Error ? e.message : '入力値を確認してください。');
      return;
    }
    if (Object.keys(patch).length === 0) {
      closeSaveDialog(() => setEditOpen(false));
      return;
    }
    setSaving(true);
    try {
      await readActionResult(updateLaborPremiumType(orgId, editTarget.id, patch));
      if (activeDialog.current === submittedDialog) closeSaveDialog(() => setEditOpen(false));
      await load();
    } catch (e) {
      showSaveError(e, '更新に失敗しました', submittedDialog);
    } finally {
      setSaving(false);
    }
  };

  const handleAddOpen = () => {
    openSaveDialog();
    setAddState(defaultEditState());
    setAddOpen(true);
  };

  const handleAddSave = async () => {
    const submittedDialog = activeDialog.current;
    setSaveError(null);
    setSaving(true);
    try {
      await readActionResult(createLaborPremiumType(orgId, {
        name: addState.name,
        rate: parseFloat(addState.ratePercent) / 100,
        calc_method: addState.calc_method,
        night_start_hour: parseInt(addState.night_start_hour),
        night_end_hour: parseInt(addState.night_end_hour),
      }));
      if (activeDialog.current === submittedDialog) {
        closeSaveDialog(() => setAddOpen(false));
        setAddState(defaultEditState());
      }
      await load();
    } catch (e) {
      showSaveError(e, '追加に失敗しました', submittedDialog);
    } finally {
      setSaving(false);
    }
  };

  const calcMethodLabel = (m: string) => m === 'additive' ? '加算' : '乗算';
  const overtimeRuleLabel = (row: PremiumRow) => {
    if (row.builtin_type !== 'overtime') return null;
    if (row.variable_working_hours_enabled && row.variable_overtime_threshold_hours != null) {
      const period = row.variable_overtime_period === 'week' ? '週' : '月';
      return `変形労働: ${period}${row.variable_overtime_threshold_hours}h超`;
    }
    const daily = row.overtime_daily_threshold_hours != null ? `日${row.overtime_daily_threshold_hours}h超` : null;
    const weekly = row.overtime_weekly_threshold_hours != null ? `週${row.overtime_weekly_threshold_hours}h超` : null;
    return [daily, weekly].filter(Boolean).join(' / ') || null;
  };

  const saveErrorAlert = saveError && (
    <Alert severity="error" sx={{ flexBasis: '100%', mb: 1 }}
      action={needsActionRecovery(saveError.cause) ? <RecoveryLogoutButton /> : undefined}>
      {saveError.message}
    </Alert>
  );
  const errorAlert = error && <Alert severity="error" sx={{ mb: 2 }} action={needsActionRecovery(errorCause) ? <RecoveryLogoutButton /> : <AppButton variant="text" intent="secondary" onClick={() => void load()}>再試行</AppButton>}>{error}</Alert>;
  // The list refresh from an earlier save must not replace a newly opened dialog,
  // including when that refresh fails. Keep the existing list error/retry outside the dialog.
  const dialogOpen = editOpen || addOpen;
  if (loadFailed && !dialogOpen) return <Box>{errorAlert}</Box>;
  if (loading && !dialogOpen) return <Box py={3} textAlign="center"><CircularProgress size={24} /></Box>;

  return (
    <Box>
      {errorAlert}

      <Box sx={{ display: { xs: 'none', sm: 'block' }, overflowX: 'auto' }}>
        <Table size="small" sx={{ minWidth: 520 }}>
          <TableHead>
            <TableRow>
              <TableCell>種別名</TableCell>
              <TableCell align="right">率</TableCell>
              <TableCell>計算方法</TableCell>
              <TableCell>加算対象</TableCell>
              <TableCell>有効</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow><TableCell colSpan={6} align="center">{NO_LEGACY_RULES}</TableCell></TableRow>
            ) : (
              rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell sx={{ minWidth: 140 }}>{row.name}</TableCell>
                  <TableCell align="right">{formatRatePercent(row.rate)}%</TableCell>
                  <TableCell>
                    <Chip size="small" label={calcMethodLabel(row.calc_method)} />
                  </TableCell>
                  <TableCell>
                    {overtimeRuleLabel(row) ? (
                      <Chip size="small" label={overtimeRuleLabel(row)} variant="outlined" />
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <SwitchField
                      checked={row.is_enabled}
                      onChange={() => handleToggleEnabled(row)}
                      size="small"
                    />
                  </TableCell>
                  <TableCell>
                    <AppButton variant="text" intent="secondary" size="small" onClick={() => handleEditOpen(row)}>編集</AppButton>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Box>

      <Stack spacing={1.5} sx={{ display: { xs: 'flex', sm: 'none' } }}>
        {rows.length === 0 ? (
          <Box sx={{ py: 3, textAlign: 'center', color: 'text.secondary' }}>{NO_LEGACY_RULES}</Box>
        ) : (
          rows.map((row) => (
            <Box
              key={row.id}
              sx={{
                p: 1.5,
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: 2,
                bgcolor: 'background.paper',
              }}
            >
              <Stack spacing={1.25}>
                <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1}>
                  <Box sx={{ minWidth: 0 }}>
                    <Box sx={{ fontWeight: 'bold', overflowWrap: 'anywhere' }}>{row.name}</Box>
                    <Stack direction="row" spacing={1} alignItems="center" mt={0.75}>
                      <Chip size="small" label={`${formatRatePercent(row.rate)}%`} color="primary" variant="outlined" />
                      <Chip size="small" label={calcMethodLabel(row.calc_method)} />
                      {overtimeRuleLabel(row) && <Chip size="small" label={overtimeRuleLabel(row)} variant="outlined" />}
                    </Stack>
                  </Box>
                  <SwitchField
                    checked={row.is_enabled}
                    onChange={() => handleToggleEnabled(row)}
                    size="small"
                  />
                </Stack>
                <AppButton size="small" variant="outlined" intent="secondary" onClick={() => handleEditOpen(row)} sx={{ alignSelf: 'stretch' }}>
                  編集
                </AppButton>
              </Stack>
            </Box>
          ))
        )}
      </Stack>

      <Box mt={2}>
        <AppButton variant="outlined" intent="secondary" size="small" onClick={handleAddOpen} sx={{ width: { xs: '100%', sm: 'auto' } }}>
          種別を追加
        </AppButton>
      </Box>

      {/* Edit Dialog */}
      <AppDialog
        open={editOpen}
        onClose={() => closeSaveDialog(() => setEditOpen(false))}
        actionsSx={saveError ? { flexWrap: 'wrap' } : undefined}
        maxWidth="xs"
        title="従来集計用の割り増し種別を編集"
        aria-describedby={editPurposeId}
        actions={(
          <>
            {saveErrorAlert}
            <AppButton variant="text" intent="secondary" onClick={() => closeSaveDialog(() => setEditOpen(false))}>キャンセル</AppButton>
            <AppButton onClick={handleEditSave} disabled={saving || !editState.name}>
              {saving ? '保存中...' : '保存'}
            </AppButton>
          </>
        )}
      >
          <Stack spacing={2} mt={1}>
            <Typography id={editPurposeId} variant="body2" color="text.secondary">{RULE_PURPOSE_NOTICE}</Typography>
            {editError && <Alert severity="error">{editError}</Alert>}
            <AppTextField
              label="種別名"
              value={editState.name}
              onChange={(e) => setEditState(s => ({ ...s, name: e.target.value }))}
              fullWidth size="small"
            />
            <NumberField
              label="割り増し率 (%)"
              value={editState.ratePercent}
              onChange={(e) => setEditState(s => ({ ...s, ratePercent: e.target.value }))}
              fullWidth size="small"
              slotProps={{ htmlInput: { min: 0, step: 0.01 } }}
            />
            <SelectField
              label="計算方法"
              value={editState.calc_method}
              onChange={(value) => setEditState(s => ({ ...s, calc_method: value as 'additive' | 'multiplicative' }))}
              options={[
                { value: 'additive', label: '加算 (additive)' },
                { value: 'multiplicative', label: '乗算 (multiplicative)' },
              ]}
            />
            {(editTarget?.builtin_type === 'night' || editTarget?.builtin_type === 'custom') && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                <NumberField
                  label="深夜開始 (時)"
                  placeholder="未設定"
                  value={editState.night_start_hour}
                  onChange={(e) => setEditState(s => ({ ...s, night_start_hour: e.target.value }))}
                  size="small"
                  slotProps={{ htmlInput: { min: 0, max: 23 } }}
                />
                <NumberField
                  label="深夜終了 (時)"
                  placeholder="未設定"
                  value={editState.night_end_hour}
                  onChange={(e) => setEditState(s => ({ ...s, night_end_hour: e.target.value }))}
                  size="small"
                  slotProps={{ htmlInput: { min: 0, max: 23 } }}
                />
              </Stack>
            )}
            {editTarget?.builtin_type === 'overtime' && (
              <Stack spacing={1.5}>
                <SwitchField
                  checked={editState.variable_working_hours_enabled}
                  onChange={(e) => {
                    const enabled = e.target.checked;
                    setEditState(s => ({
                      ...s,
                      variable_working_hours_enabled: enabled,
                      // Keep the old default only when explicitly enabling a previously disabled rule.
                      ...(enabled && !editTarget.variable_working_hours_enabled ? {
                        variable_overtime_period: s.variable_overtime_period || 'month',
                        variable_overtime_threshold_hours: s.variable_overtime_threshold_hours || '160',
                      } : {}),
                    }));
                  }}
                  label="従来集計に変形労働時間制の設定を適用"
                />
                {editState.variable_working_hours_enabled ? (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    <SelectField
                      label="集計期間"
                      value={editState.variable_overtime_period}
                      onChange={(value) => setEditState(s => ({ ...s, variable_overtime_period: value as 'week' | 'month' }))}
                      options={[
                        { value: '', label: '未設定', disabled: true },
                        { value: 'week', label: '週単位' },
                        { value: 'month', label: '月単位' },
                      ]}
                    />
                    <NumberField
                      label="期間内の加算対象 (h超)"
                      placeholder="未設定"
                      value={editState.variable_overtime_threshold_hours}
                      onChange={(e) => setEditState(s => ({ ...s, variable_overtime_threshold_hours: e.target.value }))}
                      size="small"
                      slotProps={{ htmlInput: { min: 0, step: 0.5 } }}
                    />
                  </Stack>
                ) : (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    <NumberField
                      label="日次閾値 (h)"
                      placeholder="未設定"
                      value={editState.overtime_daily_threshold_hours}
                      onChange={(e) => setEditState(s => ({ ...s, overtime_daily_threshold_hours: e.target.value }))}
                      size="small"
                      slotProps={{ htmlInput: { min: 0, step: 0.5 } }}
                    />
                    <NumberField
                      label="週次閾値 (h)"
                      placeholder="未設定"
                      value={editState.overtime_weekly_threshold_hours}
                      onChange={(e) => setEditState(s => ({ ...s, overtime_weekly_threshold_hours: e.target.value }))}
                      size="small"
                      slotProps={{ htmlInput: { min: 0, step: 1 } }}
                    />
                  </Stack>
                )}
              </Stack>
            )}
          </Stack>
      </AppDialog>

      {/* Add Dialog */}
      <AppDialog
        open={addOpen}
        onClose={() => closeSaveDialog(() => setAddOpen(false))}
        actionsSx={saveError ? { flexWrap: 'wrap' } : undefined}
        maxWidth="xs"
        title="従来集計用の割り増し種別を追加"
        aria-describedby={addPurposeId}
        actions={(
          <>
            {saveErrorAlert}
            <AppButton variant="text" intent="secondary" onClick={() => closeSaveDialog(() => setAddOpen(false))}>キャンセル</AppButton>
            <AppButton onClick={handleAddSave} disabled={saving || !addState.name}>
              {saving ? '追加中...' : '追加'}
            </AppButton>
          </>
        )}
      >
          <Stack spacing={2} mt={1}>
            <Typography id={addPurposeId} variant="body2" color="text.secondary">{RULE_PURPOSE_NOTICE}</Typography>
            <AppTextField
              label="種別名"
              value={addState.name}
              onChange={(e) => setAddState(s => ({ ...s, name: e.target.value }))}
              fullWidth size="small"
            />
            <NumberField
              label="割り増し率 (%)"
              value={addState.ratePercent}
              onChange={(e) => setAddState(s => ({ ...s, ratePercent: e.target.value }))}
              fullWidth size="small"
              slotProps={{ htmlInput: { min: 0, step: 1 } }}
            />
            <SelectField
              label="計算方法"
              value={addState.calc_method}
              onChange={(value) => setAddState(s => ({ ...s, calc_method: value as 'additive' | 'multiplicative' }))}
              options={[
                { value: 'additive', label: '加算 (additive)' },
                { value: 'multiplicative', label: '乗算 (multiplicative)' },
              ]}
            />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <NumberField
                label="深夜開始 (時)"
                value={addState.night_start_hour}
                onChange={(e) => setAddState(s => ({ ...s, night_start_hour: e.target.value }))}
                size="small"
                slotProps={{ htmlInput: { min: 0, max: 23 } }}
              />
              <NumberField
                label="深夜終了 (時)"
                value={addState.night_end_hour}
                onChange={(e) => setAddState(s => ({ ...s, night_end_hour: e.target.value }))}
                size="small"
                slotProps={{ htmlInput: { min: 0, max: 23 } }}
              />
            </Stack>
          </Stack>
      </AppDialog>
    </Box>
  );
}
