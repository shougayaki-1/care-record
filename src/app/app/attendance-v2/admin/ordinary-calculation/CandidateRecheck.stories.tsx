import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { CloseCasePanel } from '../closing/CloseCasePanel';
import { closeNavigation } from '../closing/closeNavigation';
import { OrdinaryCalculationScreen } from './OrdinaryCalculationScreen';
import type { CandidateRecheckAction, CandidateStatus } from './candidateRecheckServer';

const caseId = '45500000-0000-4000-8000-000000000004';
const time = { href: '/app/attendance-v2/admin/ordinary-calculation/' + caseId };
const amount = { href: '/app/attendance-v2/admin/ordinary-payroll-candidate/' + caseId };
const periodStart = '2027-03-01', periodEndExclusive = '2027-04-01';
const view = { status: 'held', reason: 'actual', periodStart, periodEndExclusive } as const;
const recheck = (data: CandidateStatus): CandidateRecheckAction => async () => ({ ok: true, data });
const meta = {
  title: 'Attendance V2/算定候補の再照合',
  component: OrdinaryCalculationScreen,
  parameters: { layout: 'fullscreen' },
  args: {
    view,
    recheckAction: recheck({
      periodStart, time, amount: { ...amount, state: 'comparison', shortfall: true },
    }),
  },
} satisfies Meta<typeof OrdinaryCalculationScreen>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ReadAfterReview: Story = {
  name: '保留中の時間候補を再照合し、支給額の比較と区別する',
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(page.getByText(/前後の勤務日も確認/)).toBeVisible();
    await expect(page.queryByRole('link', { name: /支給額/ })).toBeNull();
    page.getByRole('button', { name: '候補を再照合' }).focus();
    await userEvent.keyboard('{Enter}');
    await expect(await page.findByText('時間候補を確認できます。')).toBeVisible();
    await waitFor(() => expect(page.getByRole('status')).toHaveFocus());
    await expect(page.getByText(/内部の支給額候補は比較用/)).toBeVisible();
    await expect(page.getByText(/不足の可能性/)).toBeVisible();
    await expect(page.queryByText(/算定を保留しています/)).toBeNull();
    await userEvent.tab();
    await expect(page.getByRole('link', { name: '時間の詳細を開く' })).toHaveFocus();
    await userEvent.tab();
    await expect(page.getByRole('link', { name: '支給額の詳細を開く' })).toHaveFocus();
    await expect(page.getByRole('link', { name: '支給額の詳細を開く' })).toHaveAttribute('href', amount.href);
  },
};

export const FinalizedTicket: Story = {
  name: '締め済みの票で時間候補だけを照合する',
  render: () => {
    const ticket = { status: 'finalized' } as const;
    const receipt = { workspace: 'synthetic', deadline: Date.parse('2099-01-01'), view };
    const navigation = closeNavigation(caseId, ticket, {}, receipt.workspace, receipt, null, undefined);
    return <CloseCasePanel lane="month" view={ticket} navigation={navigation}
      recheckAction={recheck({ periodStart, time: { ...time, reason: 'calendar' } })} />;
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(page.getByText(/対象月は締め済み/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'この案件の時間候補を確認' })).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '候補を再照合' }));
    await expect(await page.findByText(/人間が確定した個人休日暦/)).toBeVisible();
    await expect(page.getByRole('link', { name: '時間の詳細を開く' })).toHaveAttribute('href', time.href);
    await expect(page.queryByRole('link', { name: /支給額/ })).toBeNull();
    await expect(page.queryByText(/対象月は締め済み/)).toBeNull();
  },
};

// Use a separate viewport for each width so breakpoint rules apply to the
// measured content too. Clone only the synthetic story and its styles.
function checkWidths(canvasElement: HTMLElement) {
  const parent = canvasElement.ownerDocument;
  const frame = parent.createElement('iframe');
  frame.style.cssText = 'border:0;position:fixed;left:-2000px;height:1024px;';
  frame.title = '合成画面の幅検査';
  parent.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    for (const sheet of Array.from(parent.styleSheets)) {
      const style = doc.createElement('style');
      style.textContent = Array.from(sheet.cssRules, rule => rule.cssText).join('\n');
      doc.head.append(style);
    }
    doc.body.append(canvasElement.cloneNode(true));
    const problems: string[] = [];
    for (const width of [320, 360, 390, 768, 1024, 1280]) {
      frame.style.width = width + 'px';
      for (const size of [16, 32]) {
        doc.documentElement.style.fontSize = size + 'px';
        if (doc.documentElement.scrollWidth > width + 1) problems.push(width + '/' + size + ' page');
        for (const element of doc.querySelectorAll('main, section, [role="status"], p, a, button')) {
          if (element.scrollWidth > element.clientWidth + 1) problems.push(width + '/' + size + ' ' + element.tagName);
        }
      }
    }
    return problems;
  } finally {
    frame.remove();
  }
}

export const HeldAtNarrowWidths: Story = {
  name: '保留の理由と再照合の操作を拡大表示する',
  args: { recheckAction: recheck({ periodStart, time: { ...time, reason: 'actual' }, amount: { ...amount, state: 'held' } }) },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(checkWidths(canvasElement)).toEqual([]);
    await userEvent.click(page.getByRole('button', { name: '候補を再照合' }));
    await expect(await page.findByText(/支給額の算定は保留中/)).toBeVisible();
    await expect(checkWidths(canvasElement)).toEqual([]);
  },
};
