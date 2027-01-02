'use client';

import { useState } from 'react';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { AppButton, AppTextField } from '@/components/ui';
import { useMcpControlRead } from './useMcpControlRead';
import { McpControlReadStatus } from './McpControlReadStatus';
import { useMcpControlConfirmation } from './useMcpControlConfirmation';
import { useToast } from '@/components/ui/ToastProvider';
import { getMcpMasterEditControl, setMcpMasterEditControl } from '@/app/actions/mcpMasterEditControl';
import { getActionErrorMessage, readActionResult } from '@/utils/actionResult';

const fields = [
  ['provider', 'AI提供先'], ['processing', 'データ処理条件'], ['region', '保存地域'],
  ['retention', '保存期間・ログ保持'], ['secondary_use', '二次利用'], ['notice', '利用者への説明'],
] as const;

export function McpMasterEditSettings({ organizationId }: { organizationId: string }) {
  return <McpMasterEditSettingsForOrg key={organizationId} organizationId={organizationId} />;
}

function McpMasterEditSettingsForOrg({ organizationId }: { organizationId: string }) {
  const { enabled, setEnabled, conditions, setConditions, loading, retryLoad } =
    useMcpControlRead(organizationId, getMcpMasterEditControl);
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
        ? '確認項目の内容と根拠を確認し、この事業所のAIマスタ変更を有効にしますか？ 外部AIへの情報提供は利用するサービスの条件にも従います。'
        : 'この事業所のAIマスタ変更を停止しますか？ 既存のマスタは変更されません。',
      confirmText: next ? '確認して有効にする' : '停止する',
      confirmColor: next ? 'primary' : 'warning',
    });
    if (!accepted || accepted.aborted) return;
    setSaving(true);
    try {
      await readActionResult(setMcpMasterEditControl(organizationId, next, conditions, true));
      if (accepted.aborted) return;
      setEnabled(next);
      showToast(next ? 'AIマスタ変更を有効にしました' : 'AIマスタ変更を停止しました', 'success');
    } catch (error) {
      if (!accepted.aborted) showToast(getActionErrorMessage(error), 'error');
    }
    finally { setSaving(false); }
  }

  return <Box component="section" sx={{ minWidth: 0, py: { xs: 1, sm: 1.5 } }}>
    <Typography component="h2" variant="h6" gutterBottom>AIアプリからのマスタ変更</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>利用者名とスタッフの氏名・雇用形態・勤務形態の変更案を作成します。本人が画面で確認するまでは変更されません。事業所ごとに提供条件を確認してから有効にしてください。確認結果と根拠には個人情報や秘密情報を入力しないでください。</Typography>
    {enabled === null ? (
      <McpControlReadStatus feature="AIマスタ変更" loading={loading} retryLoad={retryLoad} />
    ) : <Stack spacing={2}>
      <Alert severity={enabled ? 'success' : 'info'}>事業所の設定: {enabled ? '有効' : '停止中'}。環境全体の設定によっては利用できない場合があります。利用者・スタッフ検索も別途有効である必要があります。</Alert>
      {enabled && <Box><AppButton onClick={() => void change(!enabled)} disabled={saving} intent={enabled ? 'warning' : 'primary'}>{enabled ? 'AIマスタ変更を停止' : '確認して有効化'}</AppButton></Box>}
      {fields.map(([key, label]) => <AppTextField key={key} label={`${label}の確認結果・根拠`} value={conditions[key]} onChange={event => setConditions({ ...conditions, [key]: event.target.value })} slotProps={{ htmlInput: { maxLength: 500 } }} disabled={saving} multiline />)}
      {!enabled && <Box><AppButton onClick={() => void change(!enabled)} disabled={saving} intent={enabled ? 'warning' : 'primary'}>{enabled ? 'AIマスタ変更を停止' : '確認して有効化'}</AppButton></Box>}
    </Stack>}
  </Box>;
}
