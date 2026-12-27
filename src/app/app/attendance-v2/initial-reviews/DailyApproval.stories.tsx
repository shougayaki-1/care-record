import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { DailyApproval } from './DailyApproval';

const workDate = '2026-06-30';
const view = { workDate, workedSeconds: 7200, decisionState: 'pending' as const,
  intervals: [{ kind: 'work' as const, from: '08:00:00', until: '10:00:00' }] };
const meta = {
  title: 'Attendance V2/Manual daily approval',
  component: DailyApproval,
  args: { workDate, rows: [
    { caseId: '31100000-0000-4000-8000-000000000001', view: { ...view, workerLabel: '合成職員A' }, approve: fn(async () => 'approved' as const) },
    { caseId: '31100000-0000-4000-8000-000000000002', view: { ...view, workerLabel: '合成職員B' }, approve: fn(async () => 'changed' as const) },
    { caseId: '31100000-0000-4000-8000-000000000003', view: { ...view, workerLabel: '合成職員C', decisionState: 'remanded' as const } },
  ] },
} satisfies Meta<typeof DailyApproval>;
export default meta;

export const ConcurrentChange: StoryObj<typeof meta> = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('対象外：差し戻し済み')).toBeVisible();
    await expect(canvas.getByRole('button', { name: '選択した0件を確認' })).toBeDisabled();
    for (const box of canvas.getAllByRole('checkbox')) await userEvent.click(box);
    await userEvent.click(canvas.getByRole('button', { name: '選択した2件を確認' }));
    const dialog = within(await within(canvasElement.ownerDocument.body).findByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: '2件を承認' }));
    await waitFor(() => expect(canvas.getByText(/承認成功1件/)).toHaveFocus());
    await expect(canvas.getByText(/承認対象から外れました/)).toBeVisible();
    await expect(canvas.queryByRole('checkbox')).not.toBeInTheDocument();
  },
};

export const MonthlySelection: StoryObj<typeof meta> = {
  render: ({ rows }) => <DailyApproval monthPage={{
    month: '2026-06', corrections: 1, back: '/app/attendance-v2/initial-reviews/workbench?month=2026-06',
    detailQuery: '?returnMonth=2026-06',
  }} rows={rows.slice(0, 2).map((row, index) => ({
    ...row, view: { ...row.view, workDate: index ? '2026-06-30' : '2026-06-29', workerLabel: '合成職員' },
  }))} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/訂正1件は対象外/)).toBeVisible();
    await userEvent.click(canvas.getByRole('checkbox', { name: /2026-06-29/ }));
    await userEvent.click(canvas.getByRole('button', { name: '選択した1件を確認' }));
    const dialog = within(await within(canvasElement.ownerDocument.body).findByRole('dialog'));
    await expect(dialog.getByRole('heading', { name: /2026-06-29/ })).toBeInTheDocument();
    await expect(dialog.queryByRole('heading', { name: /2026-06-30/ })).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: '1件を承認' }));
    await waitFor(() => expect(canvas.getByText(/承認成功1件/)).toHaveFocus());
    await expect(args.rows[1].approve).not.toHaveBeenCalled();
  },
};
