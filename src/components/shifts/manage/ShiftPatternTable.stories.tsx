import { useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import createCache, { type EmotionCache } from '@emotion/cache';
import { CacheProvider } from '@emotion/react';
import { CssBaseline, ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { ShiftFetchStatus } from '../ShiftFetchStatus';
import { ShiftPatternTable } from './ShiftPatternTable';
const meta = {
  title: 'Shifts/Manage/PatternTable', component: ShiftPatternTable,
  args: { patterns: [{ id: 'pattern', client_id: 'client', title: '訪問', start_time: '09:00:00', end_time: '10:00:00',
    rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE', clients: { name: '利用者' }, shift_pattern_staffs: [] }],
    mastersReady: true, canEditShift: true, canDeleteShift: true, onEdit: fn(), onDelete: fn() },
} satisfies Meta<typeof ShiftPatternTable>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Empty: Story = { args: { patterns: [] }, play: async ({ canvasElement }) => {
  await expect(within(canvasElement).getByText('ひな形が登録されていません')).toBeVisible();
} };
export const Normal: Story = { play: async ({ canvasElement, args }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByText('2週間に1回 月, 水')).toBeVisible();
  await expect(canvas.getByText('未割り当て')).toBeVisible();
  await userEvent.click(canvas.getByRole('button', { name: /^ひな形を編集：/ }));
  await expect(args.onEdit).toHaveBeenCalledWith(args.patterns[0]);
  await userEvent.click(canvas.getByRole('button', { name: /^ひな形を削除：/ }));
  await expect(args.onDelete).toHaveBeenCalledWith('pattern');
} };
export const ReadOnly: Story = { args: { canEditShift: false, canDeleteShift: false }, play: async ({ canvasElement }) => {
  await expect(within(canvasElement).queryByRole('button')).not.toBeInTheDocument();
} };
export const MasterFailure: Story = { args: { mastersReady: false }, render: args => <>
  <ShiftFetchStatus masterStatus="error" countStatus="success" showCount={false} onRetryMaster={fn()} onRetryCount={fn()} />
  <ShiftPatternTable {...args} />
</>, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByText(/シフトの閲覧はできます/)).toBeVisible();
  const edit = canvas.getByRole('button', { name: /^ひな形を編集：/ });
  await expect(edit).toBeDisabled();
  const help = '利用者・スタッフ情報の取得後にひな形を編集できます。';
  await expect(canvas.getByText(help)).toBeVisible();
  await expect(edit).toHaveAccessibleDescription(help);
  await expect(canvas.getByRole('button', { name: 'マスタを再試行' })).toBeEnabled();
  await expect(canvas.getByRole('button', { name: /^ひな形を削除：/ })).toBeEnabled();
} };

const pattern = (id: string, client: string, rrule: string, start: string, staff: { staff_id: string; staffs: { name: string } }[] = []) => ({
  id, client_id: client, title: '訪問', start_time: start, end_time: '18:00:00', rrule,
  clients: { name: client }, shift_pattern_staffs: staff,
});
const helperA = { staff_id: 'a', staffs: { name: 'ヘルパーA' } };
const helperB = { staff_id: 'b', staffs: { name: 'ヘルパーB' } };
export const SortingAndGrouping: Story = {
  args: { patterns: [
    pattern('none', '利用者D', 'FREQ=WEEKLY', '08:00:00'),
    pattern('tue', '利用者C', 'FREQ=WEEKLY;BYDAY=TU', '08:00:00', [helperA]),
    pattern('multi', '利用者B', 'FREQ=WEEKLY;BYDAY=WE,MO', '10:00:00', [helperA, helperB]),
    pattern('early', '利用者A', 'FREQ=WEEKLY;BYDAY=MO', '09:00:00'),
  ] },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const rows = () => canvas.getAllByRole('row').slice(1).map(row => row.textContent ?? '');
    await expect(canvas.getByRole('radio', { name: 'すべて混合' })).toBeChecked();
    await expect(rows().map(row => row.match(/利用者[A-D]/)?.[0])).toEqual(['利用者A', '利用者B', '利用者C', '利用者D']);
    await expect(canvas.getByText('毎週 水, 月')).toBeVisible();
    await userEvent.click(canvas.getByRole('radio', { name: 'ヘルパーごと' }));
    await expect(canvas.getAllByText('利用者B')).toHaveLength(2);
    await expect(rows().filter(row => row.includes('利用者B') || row.includes('利用者C')).map(row => row.match(/利用者[B-C]/)?.[0])).toEqual(['利用者B', '利用者C', '利用者B']);
    await expect(canvas.getAllByText('未割り当て').length).toBeGreaterThan(0);
    const multiRows = canvas.getAllByRole('row').filter(row => row.textContent?.includes('利用者B'));
    await userEvent.click(within(multiRows[1]).getByRole('button', { name: /^ひな形を編集：/ }));
    await expect(args.onEdit).toHaveBeenCalledWith(args.patterns[2]);
    await userEvent.click(within(multiRows[1]).getByRole('button', { name: /^ひな形を削除：/ }));
    await expect(args.onDelete).toHaveBeenCalledWith('multi');
    await userEvent.click(canvas.getByRole('radio', { name: '利用者ごと' }));
    await expect(canvas.getAllByText('利用者B')).toHaveLength(2);
    await expect(canvas.getAllByRole('row').filter(row => row.textContent?.includes('利用者B'))).toHaveLength(2);
  },
};

function PatternTableFrame({ width, args }: { width: number; args: ComponentProps<typeof ShiftPatternTable> }) {
  const [target, setTarget] = useState<{ document: Document; cache: EmotionCache } | null>(null);
  return <>
    <iframe title={`ひな形一覧 ${width}px`} srcDoc="<!doctype html><html lang='ja'><body></body></html>"
      style={{ display: 'block', width, height: 560, border: 0 }}
      onLoad={event => {
        const document = event.currentTarget.contentDocument;
        if (document) setTarget({ document, cache: createCache({ key: 'pattern-table-frame', container: document.head }) });
      }} />
    {target && createPortal(<CacheProvider value={target.cache}><ThemeProvider theme={theme}>
      <CssBaseline /><ShiftPatternTable {...args} />
    </ThemeProvider></CacheProvider>, target.document.body)}
  </>;
}

export const ResponsiveTable: Story = {
  parameters: { layout: 'fullscreen' },
  render: args => <>{[320, 768].map(width => <PatternTableFrame key={width} width={width} args={args} />)}</>,
  play: async ({ canvasElement }) => {
    for (const width of [320, 768]) {
      const frame = within(canvasElement).getByTitle(`ひな形一覧 ${width}px`) as HTMLIFrameElement;
      const frameCanvas = () => within(frame.contentDocument!.body);
      await waitFor(() => expect(frameCanvas().getByRole('region', { name: '登録済みのひな形パターン一覧' })).toBeVisible());
      const region = frameCanvas().getByRole('region', { name: '登録済みのひな形パターン一覧' });
      const edit = frameCanvas().getByRole('button', { name: /^ひな形を編集：利用者、09:00 〜 10:00/ });
      const remove = frameCanvas().getByRole('button', { name: /^ひな形を削除：利用者、09:00 〜 10:00/ });
      await expect(region.tabIndex).toBe(0);
      region.focus();
      await expect(region).toHaveFocus();
      await expect(frame.contentDocument!.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      if (width === 320) {
        await expect(region.scrollWidth).toBeGreaterThan(region.clientWidth);
        region.scrollLeft = region.scrollWidth;
        await expect(region.scrollLeft).toBeGreaterThan(0);
        await expect(edit.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        await expect(remove.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      }
    }
  },
};

export const IdenticalNamesInSeparateGroups: Story = {
  args: {
    patterns: [
      { ...pattern('synthetic-pattern-a', '同名利用者', 'FREQ=WEEKLY;BYDAY=MO', '09:00:00', [
        { staff_id: 'synthetic-staff-a', staffs: { name: '同名担当' } },
      ]), client_id: 'synthetic-client-a' },
      { ...pattern('synthetic-pattern-b', '同名利用者', 'FREQ=WEEKLY;BYDAY=MO', '09:00:00', [
        { staff_id: 'synthetic-staff-b', staffs: { name: '同名担当' } },
      ]), client_id: 'synthetic-client-b' },
    ], onEdit: fn(), onDelete: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    for (const mode of ['ヘルパーごと', '利用者ごと']) {
      await userEvent.click(canvas.getByRole('radio', { name: mode }));
      for (const [index, item] of args.patterns.entries()) {
        const groupNumber = index + 1;
        await expect(canvas.getByText(`（第${groupNumber}組）`)).toBeVisible();
        const edit = canvas.getByRole('button', { name: new RegExp(`^ひな形を編集：.*第${groupNumber}組：1行目`) });
        const remove = canvas.getByRole('button', { name: new RegExp(`^ひな形を削除：.*第${groupNumber}組：1行目`) });
        await expect(edit.getAttribute('aria-label')).not.toMatch(/synthetic-/);
        await expect(remove.getAttribute('aria-label')).not.toMatch(/synthetic-/);
        await userEvent.click(edit);
        await expect(args.onEdit).toHaveBeenLastCalledWith(item);
        await userEvent.click(remove);
        await expect(args.onDelete).toHaveBeenLastCalledWith(item.id);
      }
    }
  },
};
