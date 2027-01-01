'use client';

import { useState } from 'react';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { AppButton, AppTextField } from '@/components/ui';
import { useMcpControlRead } from './useMcpControlRead';
import { McpControlReadStatus } from './McpControlReadStatus';
import { useMcpControlConfirmation } from './useMcpControlConfirmation';
import { useToast } from '@/components/ui/ToastProvider';
import { getMcpShiftCreateControl, setMcpShiftCreateControl } from '@/app/actions/mcpShiftCreateControl';
import { getActionErrorMessage, readActionResult } from '@/utils/actionResult';

const fields = [
  ['provider', 'AI提供先'], ['processing', 'データ処理条件'], ['region', '保存地域'],
  ['retention', '保存期間・ログ保持'], ['secondary_use', '二次利用'], ['notice', '利用者への説明'],
] as const;

export function McpShiftCreateSettings({ organizationId }: { organizationId: string }) {
  return <McpShiftCreateSettingsForOrg key={organizationId} organizationId={organizationId} />;
}

function McpShiftCreateSettingsForOrg({ organizationId }: { organizationId: string }) {
  const { enabled, setEnabled, conditions, setConditions, loading, retryLoad } =
    useMcpControlRead(organizationId, getMcpShiftCreateControl);
  const [saving, setSaving] = useState(false);
  const confirm = useMcpControlConfirmation(organizationId);
  const { showToast } = useToast();

  async function change(next: boolean) {
    if (next && fields.some(([key]) => !conditions[key].trim() || conditions[key].length > 500)) {
      showToast('すべての確認項目を入力してください', 'error');
      return;
    }
    const accepted = await confirm({
      message: next
        ? '確認項目の内容と根拠を確認し、この事業所のAIシフト作成を有効にしますか？ 外部AIへの情報提供は利用するサービスの条件にも従います。'
        : 'この事業所のAIシフト作成を停止しますか？ 登録済みのシフトは削除されません。',
      confirmText: next ? '確認して有効にする' : '停止する',
      confirmColor: next ? 'primary' : 'warning',
    });
    if (!accepted || accepted.aborted) return;
    setSaving(true);
    try {
      await readActionResult(setMcpShiftCreateControl(organizationId, next, conditions, true));
      if (accepted.aborted) return;
      setEnabled(next);
      showToast(next ? 'AIシフト作成を有効にしました' : 'AIシフト作成を停止しました', 'success');
    } catch (error) {
      if (!accepted.aborted) showToast(getActionErrorMessage(error), 'error');
    }
    finally { setSaving(false); }
  }

  return <Box component="section" sx={{ minWidth: 0, py: { xs: 1, sm: 1.5 } }}>
    <Typography component="h2" variant="h6" gutterBottom>AIアプリからのシフト作成</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>事業所ごとに提供条件を確認してから有効にします。確認結果と根拠には個人情報や秘密情報を入力しないでください。登録は認証済み画面で本人が内容を確認した後に行います。</Typography>
    {enabled === null ? (
      <McpControlReadStatus feature="AIシフト作成" loading={loading} retryLoad={retryLoad} />
    ) : <Stack spacing={2}>
      <Alert severity={enabled ? 'success' : 'info'}>事業所の設定: {enabled ? '有効' : '停止中'}。環境全体の設定によっては利用できない場合があります。停止しても登録済みのシフトは残ります。</Alert>
      {enabled && <Box><AppButton onClick={() => void change(!enabled)} disabled={saving} intent={enabled ? 'warning' : 'primary'}>{enabled ? 'AIシフト作成を停止' : '確認して有効化'}</AppButton></Box>}
      {fields.map(([key, label]) => <AppTextField key={key} label={`${label}の確認結果・根拠`} value={conditions[key]} onChange={event => setConditions({ ...conditions, [key]: event.target.value })} slotProps={{ htmlInput: { maxLength: 500 } }} disabled={saving} multiline />)}
      {!enabled && <Box><AppButton onClick={() => void change(!enabled)} disabled={saving} intent={enabled ? 'warning' : 'primary'}>{enabled ? 'AIシフト作成を停止' : '確認して有効化'}</AppButton></Box>}
    </Stack>}
  </Box>;
}
