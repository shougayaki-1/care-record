import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { CorrectionApproval } from './CorrectionApproval';

const sample = {
  workDate: '2026-06-28', workerLabel: '合成職員', proposedSeconds: 32400,
  intervals: [
    { kind: 'work', from: '09:00:00', until: '14:00:00' },
    { kind: 'break', from: '14:00:00', until: '15:00:00' },
    { kind: 'work', from: '15:00:00', until: '19:00:00' },
  ],
} as const;
const meta = {
  title: 'Attendance V2/Manual correction approval',
  component: CorrectionApproval,
  parameters: { layout: 'fullscreen' },
  args: {
    month: '2026-06', initialCount: 1,
    back: '/app/attendance-v2/initial-reviews/workbench?month=2026-06',
    detailQuery: '?returnMonth=2026-06',
    rows: [
      { ...sample, caseId: '29100000-0000-4000-8000-000000000001',
        reason: '終業を19時に訂正', previousApprovedSeconds: 36000, approve: fn(async () => ({ ok: true, data: 'approved' } as const)) },
      { ...sample, caseId: '29100000-0000-4000-8000-000000000002',
        reason: '休憩を移動', previousApprovedSeconds: 32400, approve: fn(async () => ({ ok: true, data: 'unknown' } as const)) },
      { ...sample, caseId: '29100000-0000-4000-8000-000000000003', workDate: '2026-06-27',
        reason: '差し戻し後に再提出', previousApprovedSeconds: null, approve: fn(async () => ({ ok: true, data: 'approved' } as const)) },
    ],
  },
} satisfies Meta<typeof CorrectionApproval>;
export default meta;

export const Review: StoryObj<typeof meta> = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(page.getByText(/初回提出1件は対象外/)).toBeVisible();
    await expect(page.getByText('直近承認版との差：1時間0分減少')).toBeVisible();
    await expect(page.getByText(/実働合計に増減はありません/)).toBeVisible();
    await expect(page.getByText('直近承認版の実働：承認済みの値なし')).toBeVisible();
    await expect(page.getByRole('button', { name: '選択した0件を確認' })).toBeDisabled();
  },
};

async function checkWidths(frame: HTMLElement) {
  const root = frame.ownerDocument.documentElement;
  const previous = root.style.fontSize;
  try {
    for (const size of ['100%', '200%']) {
      root.style.fontSize = size;
      for (const width of [320, 360, 390, 768, 1024, 1280]) {
        frame.style.width = width + 'px';
        const overflow = Array.from(frame.querySelectorAll('section, button, a, label, p, h2'))
          .filter(element => element.scrollWidth > element.clientWidth + 1)
          .map(element => [element.tagName, element.textContent?.slice(0, 18), element.scrollWidth, element.clientWidth]);
        await expect(overflow, size + ' / ' + width).toEqual([]);
      }
    }
  } finally {
    root.style.fontSize = previous;
    frame.style.width = '';
  }
}

export const KeyboardAndWidths: StoryObj<typeof meta> = {
  render: args => <div data-testid="review-width"><CorrectionApproval {...args}
    closingHref="/app/attendance-v2/admin/closing" next="/app/attendance-v2/initial-reviews/workbench?month=2026-06"
    rows={[{ ...args.rows[0], workerLabel: 'A'.repeat(120), reason: 'B'.repeat(500) }]} /></div>,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await checkWidths(page.getByTestId('review-width'));
    const checkbox = page.getByRole('checkbox');
    checkbox.focus();
    await userEvent.keyboard(' ');
    await expect(checkbox).toBeChecked();
    await userEvent.tab();
    await expect(page.getByRole('link', { name: '個別の審査を開く' })).toHaveFocus();
    await userEvent.tab();
    await expect(page.getByRole('button', { name: '選択した1件を確認' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '1件を承認' })).toBeVisible());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await expect(checkbox).toBeChecked();
  },
};

export const StopOnUnknown: StoryObj<typeof meta> = {
  render: args => <div data-testid="result-width"><CorrectionApproval {...args}/></div>,
  play: async ({ canvasElement, args }) => {
    const page = within(canvasElement);
    for (const box of page.getAllByRole('checkbox')) await userEvent.click(box);
    await userEvent.click(page.getByRole('button', { name: '選択した3件を確認' }));
    const dialog = within(await within(canvasElement.ownerDocument.body).findByRole('dialog'));
    await waitFor(() => expect(dialog.getByText('申請理由：終業を19時に訂正')).toBeVisible());
    await expect(args.rows[0].approve).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole('button', { name: '3件を承認' }));
    await waitFor(() => expect(page.getByText(/承認成功1件、未送信1件、結果不明1件/)).toHaveFocus());
    await expect(page.getByText(/再送せず/)).toBeVisible();
    await expect(args.rows[2].approve).not.toHaveBeenCalled();
    await expect(page.queryByRole('checkbox')).not.toBeInTheDocument();
    await expect(page.queryByText(/申請理由/)).not.toBeInTheDocument();
    await expect(await page.findAllByRole('link', { name: '現在の状態を確認' })).toHaveLength(3);
    await checkWidths(page.getByTestId('result-width'));
  },
};
