'use client';

import { useRef, type ChangeEventHandler } from 'react';
import PhotoCamera from '@mui/icons-material/PhotoCamera';
import { IconButton, Typography } from '@/components/ui/mui';

export function RecordImagePicker({ disabled, hasSavedReport, onChange }: {
  disabled: boolean;
  hasSavedReport: boolean;
  onChange: ChangeEventHandler<HTMLInputElement>;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input ref={input} hidden accept="image/*" type="file" onChange={onChange} disabled={disabled} />
    <IconButton aria-label="画像を添付" color="primary" onClick={() => input.current?.click()} disabled={disabled} sx={{ width: 100, height: 100, border: '1px dashed', borderColor: 'divider', borderRadius: 1, flexDirection: 'column' }}>
      <PhotoCamera />
      {!hasSavedReport && <Typography variant="caption" sx={{ fontSize: 9 }}>未保存</Typography>}
    </IconButton>
  </>;
}
