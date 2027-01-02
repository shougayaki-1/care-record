'use client';

import { useRef } from 'react';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import { IconButton, InputAdornment, TextField, Tooltip, type TextFieldProps } from '@mui/material';

type MonthFieldProps = Omit<TextFieldProps, 'type'>;

export function MonthField({ slotProps, sx, ...props }: MonthFieldProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  const openPicker = () => {
    const input = inputRef.current;
    if (!input || input.disabled || input.readOnly) return;
    if (typeof input.showPicker !== 'function') { input.focus(); return; }
    try { input.showPicker(); }
    catch { input.focus(); }
  };

  return (
    <TextField
      {...props}
      type="month"
      inputRef={inputRef}
      onClick={(event) => {
        props.onClick?.(event);
        if (!event.defaultPrevented) openPicker();
      }}
      sx={[{
        bgcolor: 'background.paper',
        '& input::-webkit-calendar-picker-indicator': { display: 'none' },
      }, ...(Array.isArray(sx) ? sx : [sx])]}
      slotProps={{
        ...slotProps,
        inputLabel: { shrink: true, ...slotProps?.inputLabel },
        input: {
          ...slotProps?.input,
          endAdornment: (
            <InputAdornment position="end">
              <Tooltip title="対象月をカレンダーから選択"><span><IconButton
                disabled={props.disabled}
                edge="end"
                size="small"
                aria-label="対象月をカレンダーから選択"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  openPicker();
                }}
              >
                <CalendarMonthIcon fontSize="small" />
              </IconButton></span></Tooltip>
            </InputAdornment>
          ),
        },
      }}
    />
  );
}
