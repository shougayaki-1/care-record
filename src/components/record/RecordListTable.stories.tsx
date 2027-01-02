import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { AppButton } from '@/components/ui/AppButton';
import { Box, Button, Typography } from '@/components/ui/mui';
import { RecordListTable, type RecordListRow } from './RecordListTable';

const rows: RecordListRow[] = [
  { id: '1', status: '承認待ち', statusColor: 'warning', start: '2026/09/28 09:00', end: '2026/09/28 10:00', client: '山田 太郎', helper: '佐藤 花子', actions: <Button size="small" variant="outlined">詳細</Button> },
  { id: '2', status: '承認済み', statusColor: 'success', start: '2026/09/27 13:00', end: '2026/09/27 14:00', client: '鈴木 一郎', helper: '田中 次郎', actions: <Button size="small" variant="outlined">詳細</Button> },
];

const meta = {
  title: 'Records/RecordListTable',
  component: RecordListTable,
  tags: ['autodocs'],
  decorators: [(Story) => <Box sx={{ width: 850, maxWidth: '100%' }}><Story /></Box>],
} satisfies Meta<typeof RecordListTable>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Reports: Story = {
  args: { rows, selectedIds: ['1'], onToggle: fn(), onSelectAll: fn(), onPreview: fn(), previewId: '2',
    sort: { active: true, order: 'desc', onChange: fn() } },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const preview = canvas.getByRole('button', { name: /鈴木 一郎.*原本を確認/ });
    await expect(preview).toHaveAttribute('aria-pressed', 'true');
    await expect(preview).toHaveTextContent('原本を確認');
    preview.focus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onPreview).toHaveBeenCalledWith('2');
    await expect(args.onToggle).not.toHaveBeenCalled();
    await expect(canvas.getByRole('checkbox', { name: /山田 太郎/ })).toBeChecked();
    await expect(canvas.getByRole('checkbox', { name: /鈴木 一郎/ })).not.toBeChecked();
    await expect(canvas.getByRole('columnheader', { name: /開始/ })).toHaveAttribute('aria-sort', 'descending');
  },
};
export const MobileReports: Story = {
  parameters: { viewport: { options: { phone: { name: '360px', styles: { width: '360px', height: '800px' } } } } },
  globals: { viewport: { value: 'phone', isRotated: false } },
  args: { rows, onToggle: fn(), onSelectAll: fn(), onPreview: fn(), sort: { active: true, order: 'desc', onChange: fn() } },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const list = await canvas.findByRole('list', { name: '記録一覧' });
    await expect(list.children).toHaveLength(args.rows.length);
    const items = within(list).getAllByRole('listitem');
    await expect(items).toHaveLength(args.rows.length);
    for (const [index, row] of args.rows.entries()) await expect(items[index]).toHaveTextContent(row.client);
    await userEvent.click(canvas.getByRole('checkbox', { name: 'すべての記録を選択' }));
    await expect(args.onSelectAll).toHaveBeenCalledWith(true);
    await userEvent.click(canvas.getByRole('button', { name: /開始/ }));
    await expect(args.sort?.onChange).toHaveBeenCalledOnce();
  },
};
export const AiPending: Story = { args: { rows: [{ ...rows[0], status: '送信済み・要確認', detail: <Typography variant="caption" color="warning.main">AI取込・原本要確認</Typography>, actions: <Button size="small" variant="outlined">内容を確認・修正</Button> }] } };
export const Empty: Story = {
  args: { rows: [], emptyMessage: '確認待ちのAI送信がありません' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('status')).toHaveTextContent('確認待ちのAI送信がありません');
    await expect(canvas.queryByRole('table', { hidden: true })).toBeNull();
  },
};

const dateWarning = '終了日時が開始日時より前です';
export const DateWarning: Story = {
  args: {
    rows: [{
      ...rows[0], end: '2026/09/28 08:59', dateWarning,
      actions: <AppButton size="small" intent="danger" aria-description={dateWarning}>確認・修正</AppButton>,
    }, rows[1]],
    onToggle: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const action = canvas.getByRole('button', { name: '確認・修正' });
    await expect(action).toHaveAttribute('aria-description', dateWarning);
    await expect(canvas.getByRole('button', { name: '詳細' })).not.toHaveAttribute('aria-description');
    await expect(canvas.getAllByText(dateWarning).some(node => node.checkVisibility())).toBe(true);
  },
};
