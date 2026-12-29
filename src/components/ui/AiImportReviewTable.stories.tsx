import { responsive } from '@/test/responsive';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useState } from 'react';
import { expect, fn, userEvent, within, waitFor } from 'storybook/test';
import { AiImportReviewTable, type ReviewRow } from './AiImportReviewTable';
const sampleRow: ReviewRow = { id: 'row-1', fileIndex: 0, fileName: 'record.pdf', fileType: 'application/pdf', previewUrl: null, fileCount: 1, date: '2026-10-02', startAt: '09:00', endAt: '10:00', clientId: 'client-1', helperId: 'helper-1', travelTime: '0.5', travelMethod: 'none', travelCostYen: '0', status: 'pending', result: { meta: { date: '2026-10-02', start_at: '09:00', end_at: '10:00', client_name: 'テスト利用者', helper_names: ['テスト担当'], client_id_candidate: 'client-1', helper_id_candidates: ['helper-1'] }, values: { note: '原本と照合してください' }, confidence: 'high', warnings: ['特記事項: 判読が難しい部分があります'] } };
const meta = {
  ...responsive, title: 'UI/AiImportReviewTable', component: AiImportReviewTable, parameters: { layout: 'fullscreen', ...responsive.parameters }, args: { rows: [sampleRow], clients: [{ id: 'client-1', name: 'テスト利用者' }], helpers: [{ id: 'helper-1', name: 'テスト担当' }], formTemplate: [{ id: 'note', label: '特記事項', type: 'text', required: false }], onRowChange: fn(), onSaveSelected: fn(), onApproveRow: fn().mockResolvedValue(true), saving: false }, render: function Review(args) {
  const [rows, setRows] = useState(args.rows);
  return <AiImportReviewTable {...args} rows={rows} onRowChange={(id, changes) => setRows((previous) => previous.map((row) => row.id === id ? { ...row, ...changes } : row))} />;
} } satisfies Meta<typeof AiImportReviewTable>;
export default meta;
type Story = StoryObj<typeof meta>;
const openReview: Story['play'] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getAllByRole('button', { name: '内容を確認・修正' })[0]);
  const dialog = within(canvasElement.ownerDocument.body).getByRole('dialog', { name: '提供記録の確認・修正' });
  await waitFor(() => expect(within(dialog).getByRole('group', { name: '記録操作' })).toBeVisible());
  await expect(within(dialog).getByLabelText(/利用者/)).toBeVisible();
  await expect(within(dialog).getByLabelText(/担当スタッフ/)).toBeVisible();
  await expect(within(dialog).getByText('特記事項: 判読が難しい部分があります')).toBeVisible();
};
export const DraftReview: Story = { play: openReview };
export const SubmittedReview: Story = { args: { workflow: 'review_submissions' }, play: openReview };
export const SubmittedJstInterval: Story = {
  args: { workflow: 'review_submissions', rows: [{ ...sampleRow, date: '2026-03-08', startAt: '02:30', endAt: '03:30' }] },
  play: async (context) => {
    await openReview!(context);
    const dialog = within(context.canvasElement.ownerDocument.body).getByRole('dialog');
    await expect(within(dialog).getByRole('button', { name: '内容を確認して承認' })).toBeEnabled();
  },
};
export const SubmittedInvalidDate: Story = {
  args: { workflow: 'review_submissions', rows: [{ ...sampleRow, date: '2026-02-29' }] },
  play: async (context) => {
    await openReview!(context);
    const dialog = within(context.canvasElement.ownerDocument.body).getByRole('dialog');
    await expect(within(dialog).getByText(/記録日・開始時刻・終了時刻を修正してください/)).toBeVisible();
    await expect(within(dialog).getByRole('button', { name: '内容を確認して承認' })).toBeDisabled();
  },
};
export const Processing: Story = { args: { workflow: 'review_submissions', saving: true }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getAllByRole('button', { name: '内容を確認・修正' })[0]).toBeDisabled();
  await expect(canvas.getByRole('button', { name: '却下' })).toBeDisabled();
} };
export const SaveFailure: Story = { args: { rows: [{ ...sampleRow, status: 'confirmed', saveStatus: 'error', saveError: '保存に失敗しました。入力内容を確認して再試行してください。' }] }, play: async (context) => {
  await openReview!(context);
  const dialog = within(context.canvasElement.ownerDocument.body).getByRole('dialog', { name: '提供記録の確認・修正' });
  await expect(within(dialog).getAllByRole('alert').map((alert) => alert.textContent).join(' ')).toContain('再試行してください');
} };

// Candidate loading/failure uses the existing disabled review state while the
// page keeps files and reviewed rows available for retry.
export const CandidatesUnavailable: Story = { args: { clients: [], helpers: [], saving: true, rows: [{ ...sampleRow, status: 'confirmed' }] }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getAllByText('利用者未選択').length).toBeGreaterThan(0);
  await expect(canvas.getAllByText('スタッフ未選択').length).toBeGreaterThan(0);
  await expect(canvas.getByRole('button', { name: '選択した記録を下書き保存' })).toBeDisabled();
  for (const button of canvas.getAllByRole('button', { name: '内容を確認・修正' })) await expect(button).toBeDisabled();
} };

export const PartialSaveFailure: Story = { args: { rows: [
  { ...sampleRow, id: 'saved', status: 'confirmed', saveStatus: 'saved' },
  { ...sampleRow, id: 'failed', startAt: '11:00', endAt: '12:00', fileName: 'retry.pdf', status: 'confirmed', saveStatus: 'error', saveError: '保存に失敗しました。入力内容を確認して再試行してください。' },
] }, play: async ({ canvasElement, args }) => {
  const canvas = within(canvasElement);
  // Both layouts are mounted. Locate the visible record by its unique time.
  const record = (time: string) => {
    const label = canvas.getAllByText(new RegExp(time)).find(el => el.getClientRects().length > 0);
    const row = label?.closest('tr') ?? label?.parentElement?.parentElement;
    if (!row) throw new Error('対象の記録が見つかりません');
    return within(row);
  };
  await expect(record('09:00').getByText('保存済み')).toBeVisible();
  await expect(record('11:00').getByText('保存に失敗しました。入力内容を確認して再試行してください。')).toBeVisible();
  await userEvent.click(canvas.getByRole('button', { name: '選択した記録を下書き保存' }));
  await expect(args.onSaveSelected).toHaveBeenCalledWith(['failed']);
} };
