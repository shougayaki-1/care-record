'use client';

import { createTheme } from '@mui/material/styles';
import { brandColor } from './constants/brand';

declare module '@mui/material/styles' {
  interface TypeBackground {
    subtle: string;
    tint: string;
    muted: string;
    danger: string;
    warning: string;
    success: string;
    aiHighlight: string;
  }
}

export const designTokens = {
  brand: { main: brandColor, light: '#E8EEFC', dark: '#1B44A3', contrastText: '#FFFFFF' },
  text: { primary: '#202124', secondary: '#5F6368' },
  surface: { canvas: '#F6F7F9', paper: '#FFFFFF' },
  border: { divider: '#DADCE0', input: '#80868B' },
  status: { error: '#B3261E', warning: '#805500', dangerSurface: '#FFF5F5', warningSurface: '#FFF8E1', aiHighlight: '#FFFDE7' },
  radius: { control: 4, field: 6, card: 8, dialog: 12 },
  spacing: 8,
  type: { body: '1rem', supporting: '0.875rem', section: '1.125rem', page: '1.625rem' },
  desktop: { button: 36, input: 40, row: 40, doubleRow: 56 },
  touch: { button: 44, input: 44, row: 48, doubleRow: 64 },
  shadow: { floating: '0 8px 32px rgba(30, 42, 70, 0.12)' },
} as const;

const { brand, text, surface, status, border, radius, type, desktop, touch } = designTokens;
const touchInput = '@media (any-pointer: coarse), (hover: none)';
const focus = { outline: `3px solid ${brand.main}`, outlineOffset: 2 };
const target = {
  minHeight: desktop.button, minWidth: desktop.button,
  [touchInput]: { minHeight: touch.button, minWidth: touch.button },
};
const selected = {
  color: brand.dark, backgroundColor: brand.light, boxShadow: `inset 0 -3px ${brand.main}`,
  '&:hover': { backgroundColor: brand.light },
  '@media (forced-colors: active)': { borderBottom: '3px solid Highlight' },
};

const theme = createTheme({
  cssVariables: true,
  spacing: designTokens.spacing,
  palette: {
    mode: 'light',
    primary: brand,
    secondary: { main: text.secondary, dark: text.primary, contrastText: surface.paper },
    info: brand,
    success: { main: brand.main, dark: brand.dark, contrastText: brand.contrastText },
    error: { main: status.error, light: status.dangerSurface, contrastText: surface.paper },
    warning: { main: status.warning, light: status.warningSurface, contrastText: surface.paper },
    background: {
      default: surface.canvas, paper: surface.paper, subtle: surface.canvas, muted: surface.canvas,
      tint: brand.light, danger: status.dangerSurface, warning: status.warningSurface,
      success: surface.canvas, aiHighlight: status.aiHighlight,
    },
    action: { active: text.secondary, hover: surface.canvas, selected: brand.light },
    divider: border.divider,
    text,
  },
  shape: { borderRadius: radius.control },
  typography: {
    fontFamily: 'Roboto, "Hiragino Sans", "Yu Gothic UI", Meiryo, system-ui, sans-serif',
    fontWeightBold: 600,
    h4: { fontSize: type.page, fontWeight: 600, lineHeight: 1.35 },
    h5: { fontSize: type.page, fontWeight: 500, lineHeight: 1.35 },
    h6: { fontSize: type.section, fontWeight: 500, lineHeight: 1.4 },
    subtitle1: { fontWeight: 500 },
    body1: { fontSize: type.body },
    body2: { fontSize: type.supporting },
    caption: { fontSize: type.supporting, lineHeight: 1.5 },
    button: { fontWeight: 500, textTransform: 'none', lineHeight: 1.5 },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        ':focus-visible': focus,
        'button, a, summary, input, select, textarea': { scrollMarginBlock: 8 },
        'summary': { cursor: 'pointer', overflowWrap: 'anywhere', [touchInput]: { minHeight: touch.button } },
      },
    },
    MuiButtonBase: { styleOverrides: { root: { '&.Mui-focusVisible': focus } } },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {
          ...target, borderRadius: radius.control, paddingInline: 12, maxWidth: '100%',
          overflowWrap: 'anywhere', textAlign: 'center',
          '&:focus-visible, &.Mui-focusVisible': focus,
          '&[aria-pressed="true"]:not(.Mui-disabled)': selected,
          '&.Mui-disabled': { color: text.secondary, borderColor: border.divider, backgroundColor: surface.canvas },
          variants: [
            { props: { variant: 'contained', color: 'primary' }, style: { '&:hover': { backgroundColor: brand.dark } } },
            { props: { variant: 'outlined' }, style: {
              borderColor: border.input, '&:hover': { backgroundColor: surface.canvas, borderColor: text.secondary },
            } },
            { props: { variant: 'outlined', color: 'secondary' }, style: { color: text.primary } },
            { props: { variant: 'text' }, style: {
              paddingInline: 8, '&:hover': { textDecoration: 'underline', backgroundColor: surface.canvas },
            } },
            { props: { size: 'small' }, style: { fontSize: type.supporting } },
          ],
        },
      },
    },
    MuiIconButton: { styleOverrides: { root: { ...target, padding: 6 } } },
    MuiCheckbox: { styleOverrides: { root: { ...target, padding: 6 } } },
    MuiRadio: { styleOverrides: { root: { ...target, padding: 6 } } },
    MuiSwitch: {
      styleOverrides: {
        root: {
          [touchInput]: {
            height: touch.button, paddingBlock: 15,
            '& .MuiSwitch-switchBase': { paddingBlock: 12 },
            '&.MuiSwitch-sizeSmall': {
              width: touch.button, padding: '17px 9px',
              '& .MuiSwitch-switchBase': { padding: '14px 6px' },
            },
          },
        },
      },
    },
    MuiFormControlLabel: { styleOverrides: { root: { minWidth: 0, overflowWrap: 'anywhere', [touchInput]: { minHeight: touch.button } } } },
    MuiTab: { styleOverrides: { root: { ...target, borderRadius: 0, padding: '8px 14px', fontSize: type.body, '&.Mui-focusVisible': { ...focus, outlineOffset: -3 } } } },
    MuiTabs: {
      styleOverrides: {
        root: { minHeight: desktop.button }, indicator: { height: 3 },
        scrollButtons: { [touchInput]: { minWidth: touch.button, minHeight: touch.button } },
      },
    },
    MuiTextField: { defaultProps: { size: 'small', variant: 'outlined' } },
    MuiFormControl: { defaultProps: { size: 'small' }, styleOverrides: { root: { minWidth: 0, maxWidth: '100%' } } },
    MuiInputLabel: {
      styleOverrides: { outlined: {
        '&.MuiInputLabel-shrink': { transform: 'translate(14px, -0.55em) scale(0.75)' },
        '&.MuiInputLabel-shrink.Mui-focused': { backgroundColor: surface.paper },
      } },
    },
    MuiSelect: {
      defaultProps: { size: 'small' },
      styleOverrides: { select: { '&.MuiSelect-select': {
        whiteSpace: 'normal', overflowWrap: 'anywhere', height: 'auto',
        [touchInput]: { minHeight: touch.input, boxSizing: 'border-box', display: 'flex', alignItems: 'center', flexWrap: 'wrap' },
      } } },
    },
    MuiNativeSelect: {
      styleOverrides: { select: {
        '&.MuiNativeSelect-select': {
          boxSizing: 'border-box', height: 'auto', minHeight: desktop.input,
          WebkitAppearance: 'none', appearance: 'none',
          [touchInput]: { minHeight: touch.input },
        },
      } },
    },
    MuiMenuItem: {
      styleOverrides: { root: { whiteSpace: 'normal', overflowWrap: 'anywhere', minHeight: desktop.button,
        [touchInput]: { minHeight: touch.button } } },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          minHeight: desktop.input, borderRadius: radius.field, backgroundColor: surface.paper,
          [touchInput]: { minHeight: touch.input },
          '&:has(:focus-visible)': focus,
          '& > input:focus-visible, & > textarea:focus-visible': { outline: 'none' },
        },
        input: {
          minWidth: 0,
          '&:is(input):not(.MuiAutocomplete-input)': {
            boxSizing: 'border-box', height: 'auto', minHeight: desktop.input,
            [touchInput]: { minHeight: touch.input },
          },
        },
        notchedOutline: { borderColor: border.input },
      },
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: { backgroundImage: 'none', boxShadow: 'none' },
        rounded: { borderRadius: radius.card },
      },
    },
    MuiPopover: { styleOverrides: { paper: { boxShadow: designTokens.shadow.floating, border: `1px solid ${border.divider}` } } },
    MuiCard: {
      defaultProps: { variant: 'outlined' },
      styleOverrides: { root: { borderColor: border.divider, borderRadius: radius.card, boxShadow: 'none' } },
    },
    MuiDialog: {
      defaultProps: { fullWidth: true },
      styleOverrides: { paper: { borderRadius: radius.dialog, boxShadow: designTokens.shadow.floating } },
    },
    MuiDialogTitle: { styleOverrides: { root: { fontWeight: 500, padding: '20px 24px 12px' } } },
    MuiDialogActions: { styleOverrides: { root: { padding: '12px 24px 20px', gap: 8, flexWrap: 'wrap', '& > :not(:first-of-type)': { marginLeft: 0 } } } },
    MuiChip: {
      defaultProps: { size: 'small' },
      styleOverrides: {
        root: { borderRadius: radius.control, fontSize: type.supporting, fontWeight: 400 },
        clickable: target,
        deletable: { minHeight: desktop.button, [touchInput]: { minHeight: touch.button } },
        label: { minWidth: 0, overflowWrap: 'anywhere', lineBreak: 'anywhere' },
      },
    },
    MuiAlert: {
      styleOverrides: {
        root: { borderRadius: radius.control, overflowWrap: 'anywhere', flexWrap: 'wrap' },
        message: { flex: '1 1 10rem', minWidth: 0 },
        action: { maxWidth: '100%', paddingLeft: 4, marginRight: 0 },
      },
    },
    MuiTableHead: { styleOverrides: { root: { backgroundColor: surface.canvas } } },
    MuiTableCell: {
      styleOverrides: {
        root: { padding: '2px 12px', borderColor: border.divider, fontSize: type.supporting },
        head: { color: text.secondary, fontWeight: 500, height: desktop.button },
        body: { height: desktop.row, [touchInput]: { height: touch.row } },
        alignRight: { fontVariantNumeric: 'tabular-nums' },
      },
    },
    MuiTableRow: {
      styleOverrides: { root: {
        '&[data-lines="2"]': { height: desktop.doubleRow, [touchInput]: { height: touch.doubleRow } },
        '&.Mui-selected, &.Mui-selected:hover': { backgroundColor: brand.light },
        '&.Mui-selected > :first-of-type': { boxShadow: `inset 3px 0 ${brand.main}` },
      } },
    },
    MuiTableContainer: { styleOverrides: { root: { backgroundColor: surface.paper, boxShadow: 'none', borderRadius: 0 } } },
    MuiAppBar: {
      defaultProps: { elevation: 0, color: 'inherit' },
      styleOverrides: { root: { backgroundColor: surface.paper, color: text.primary, borderBottom: `1px solid ${border.divider}` } },
    },
  },
});

export default theme;
