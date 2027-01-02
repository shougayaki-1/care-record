import { useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import createCache, { type EmotionCache } from '@emotion/cache';
import { CacheProvider } from '@emotion/react';
import { CssBaseline, ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test';
import { ShiftMonthActions } from './ShiftMonthActions';
const meta = { title: 'Shifts/Manage/MonthActions', component: ShiftMonthActions,
  parameters: { layout: 'fullscreen' },
  args: { targetMonth: '2026-11', onMonthChange: fn(), canGenerate: true, canClear: true,
    generating: false, patternCount: 1, onPreview: fn(), onClear: fn() },
} satisfies Meta<typeof ShiftMonthActions>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Normal: Story = { play: async ({ canvasElement, args }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByRole('button', { name: '展開プレビュー' })).toHaveClass('MuiButton-colorPrimary');
  await userEvent.click(canvas.getByRole('button', { name: '展開プレビュー' })); await expect(args.onPreview).toHaveBeenCalledOnce();
  await userEvent.click(canvas.getByRole('button', { name: '消去範囲を選ぶ' })); await expect(args.onClear).toHaveBeenCalledOnce();
} };
export const Empty: Story = { args: { patternCount: 0 }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByRole('button', { name: '展開プレビュー' })).toBeDisabled();
  await expect(canvas.getByRole('button', { name: '消去範囲を選ぶ' })).toBeDisabled();
} };
export const Processing: Story = { args: { generating: true }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByRole('progressbar')).toBeVisible();
  await expect(canvas.getByLabelText('対象月')).toBeDisabled();
  await expect(canvas.getByRole('status')).toHaveTextContent('2026-11 の月次処理中です。');
  await expect(canvas.getByRole('button', { name: '展開プレビュー' })).toBeDisabled();
  await expect(canvas.getByRole('button', { name: '消去範囲を選ぶ' })).toBeDisabled();
} };
export const ReadOnly: Story = { args: { canGenerate: false, canClear: false }, play: Empty.play };

export const MissingMonth: Story = { args: { targetMonth: '' }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByLabelText('対象月')).toHaveAccessibleDescription('対象月を選択してください。');
  await expect(canvas.getByRole('button', { name: '展開プレビュー' })).toBeDisabled();
  await expect(canvas.getByRole('button', { name: '消去範囲を選ぶ' })).toBeDisabled();
} };

export const PreviewOnly: Story = { args: { canClear: false }, play: async ({ canvasElement, args }) => {
  const canvas = within(canvasElement);
  await userEvent.click(canvas.getByRole('button', { name: '展開プレビュー' }));
  await expect(args.onPreview).toHaveBeenCalledOnce();
  await expect(canvas.getByRole('button', { name: '消去範囲を選ぶ' })).toBeDisabled();
  await expect(args.onClear).not.toHaveBeenCalled();
} };

export const KeyboardActions: Story = { play: async ({ canvasElement, args }) => {
  const canvas = within(canvasElement);
  const document = canvasElement.ownerDocument;
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const month = canvas.getByLabelText('対象月');
  const preview = canvas.getByRole('button', { name: '展開プレビュー' });
  const clear = canvas.getByRole('button', { name: '消去範囲を選ぶ' });
  await userEvent.tab();
  await expect(month).toHaveFocus();
  await userEvent.tab();
  await expect(canvas.getByRole('button', { name: '対象月をカレンダーから選択' })).toHaveFocus();
  await userEvent.tab();
  await expect(preview).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  await expect(args.onPreview).toHaveBeenCalledOnce();
  await userEvent.tab();
  await expect(clear).toHaveFocus();
  await userEvent.keyboard(' ');
  await expect(args.onClear).toHaveBeenCalledOnce();
} };

function MonthActionsFrame({ width, args }: { width: number; args: ComponentProps<typeof ShiftMonthActions> }) {
  const [target, setTarget] = useState<{ document: Document; cache: EmotionCache } | null>(null);
  return <>
    <iframe title={`月次操作 ${width}px`} srcDoc="<!doctype html><html lang='ja'><body></body></html>"
      style={{ display: 'block', width, height: 430, border: 0 }}
      onLoad={event => {
        const document = event.currentTarget.contentDocument;
        if (document) setTarget({ document, cache: createCache({ key: 'month-actions-frame', container: document.head }) });
      }} />
    {target && createPortal(<CacheProvider value={target.cache}><ThemeProvider theme={theme}>
      <CssBaseline /><ShiftMonthActions {...args} />
    </ThemeProvider></CacheProvider>, target.document.body)}
  </>;
}

const widths = [320, 360, 390, 599, 600, 768, 900, 1280];
export const ResponsiveActions: Story = {
  render: args => <>{widths.map(width => <MonthActionsFrame key={width} width={width} args={args} />)}</>,
  play: async ({ canvasElement }) => {
    for (const width of widths) {
      const frame = within(canvasElement).getByTitle(`月次操作 ${width}px`) as HTMLIFrameElement;
      const canvas = () => within(frame.contentDocument!.body);
      await waitFor(() => expect(canvas().getByLabelText('対象月')).toBeVisible());
      await expect(frame.contentWindow?.innerWidth).toBe(width);
      await expect(frame.contentDocument!.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      const preview = canvas().getByRole('button', { name: '展開プレビュー' });
      const clear = canvas().getByRole('button', { name: '消去範囲を選ぶ' });
      for (const zoom of [100, 200]) {
        const root = frame.contentDocument!.documentElement;
        root.style.fontSize = zoom + '%';
        await expect(root.scrollWidth).toBeLessThanOrEqual(width);
        for (const control of [preview, clear]) {
          await expect(control.scrollWidth).toBeLessThanOrEqual(control.clientWidth);
        }
      }
      await expect(preview).toBeVisible();
      await expect(clear).toBeVisible();
      if (width <= 390) {
        await expect(preview.getBoundingClientRect().top).toBeGreaterThanOrEqual(canvas().getByLabelText('対象月').getBoundingClientRect().bottom);
        await expect(clear.getBoundingClientRect().top).toBeGreaterThanOrEqual(preview.getBoundingClientRect().bottom);
      }
    }
  },
};

export const CorrectTarget: Story = {
  render: function Render(args) {
    const [month, setMonth] = useState('2027-01');
    return <ShiftMonthActions {...args} targetMonth={month} onMonthChange={setMonth} />;
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByLabelText('対象月');
    const preview = canvas.getByRole('button', { name: '展開プレビュー' });
    const clear = canvas.getByRole('button', { name: '消去範囲を選ぶ' });
    await expect(input).toHaveValue('2027-01');
    await expect(canvas.queryByText('2027年1月')).not.toBeInTheDocument();
    await fireEvent.change(input, { target: { value: '' } });
    await expect(input).toHaveAccessibleDescription('対象月を選択してください。');
    await expect(preview).toBeDisabled();
    await expect(clear).toBeDisabled();
    await fireEvent.change(input, { target: { value: '2027-02' } });
    await expect(input).toHaveValue('2027-02');
    await expect(canvas.queryByText('2027年2月')).not.toBeInTheDocument();
    await expect(clear).toBeEnabled();
    input.focus();
    await userEvent.tab();
    await userEvent.tab();
    await expect(preview).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onPreview).toHaveBeenCalledOnce();
    await expect(args.onClear).not.toHaveBeenCalled();
  },
};
