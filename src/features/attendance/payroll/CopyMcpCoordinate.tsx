import { useState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';

export function CopyMcpCoordinate({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState('');
  return <Stack spacing={0.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
    <AppButton type="button" variant="text" intent="secondary" onClick={async () => {
      try { await navigator.clipboard.writeText(text); setCopied('コピーしました。'); }
      catch { setCopied('コピーできませんでした。下の文字列を選択してください。'); }
    }}>{label}</AppButton>
    {copied && <Typography variant="body2" role="status">{copied}</Typography>}
    {copied.startsWith('コピーできません') && <AppTextField label="対象情報" value={text} multiline
      slotProps={{ htmlInput: { readOnly: true } }} />}
  </Stack>;
}

