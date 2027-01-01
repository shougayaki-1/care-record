'use client';

import { useId, useRef, type ChangeEventHandler } from 'react';
import PhotoCamera from '@mui/icons-material/PhotoCamera';
import { IconButton, Typography } from '@/components/ui/mui';

export function RecordImagePicker({ disabled, hasSavedReport, onChange }: {
  disabled: boolean;
  hasSavedReport: boolean;
  onChange: ChangeEventHandler<HTMLInputElement>;
}) {
  const stateId = useId();
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input ref={input} hidden accept="image/*" type="file" onChange={onChange} disabled={disabled} />
    <IconButton
      aria-label="画像を添付"
      aria-describedby={hasSavedReport ? undefined : stateId}
      color="primary"
      onClick={() => input.current?.click()}
      disabled={disabled}
      sx={{ minWidth: 100, minHeight: 100, maxWidth: '100%', border: '1px dashed', borderColor: 'divider', borderRadius: '12px', flexDirection: 'column' }}
    >
      <PhotoCamera />
      {!hasSavedReport && <Typography id={stateId} variant="caption" color="text.secondary">記録未保存</Typography>}
    </IconButton>
  </>;
}
