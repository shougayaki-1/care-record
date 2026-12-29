import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { CloseCasePanel } from './CloseCasePanel';
import type { CloseCaseView } from './closeCaseWeb';
import { closeNavigation } from './closeNavigation';

const view: CloseCaseView = {
  status: 'incomplete', workerLabel: '合成職員', officeLabel: '合成事業所', expiresAt: '2099-07-01T00:00:00Z',
  periodStart: '2028-02-01', periodEndExclusive: '2028-03-01', missingDays: 2, confirmedWorkedSeconds: null,
  canReauthenticateWithPassword: true,
  days: Array.from({ length: 29 }, (_, i) => ({
    day: '2028-02-' + String(i + 1).padStart(2, '0'),
    state: i === 1 || i === 28 ? 'unconfirmed' : 'work',
    confirmedWorkedSeconds: i === 1 || i === 28 ? null : 3600,
  })),
};
const selected = '2028-02-02';
const id = '00000000-0000-4000-8000-000000000001';
const navigation = closeNavigation(id, view, { month: '2028-02', checkDay: selected }, 'synthetic', null, null, { day: selected, initial: 12, correction: 8, hasMore: true });
const meta = {
  title: 'Attendance V2/月締め前の未確認日',
  component: CloseCasePanel,
  args: { lane: 'month', view, navigation, inboxHref: '/app/attendance-v2/admin/closing/inbox' },
} satisfies Meta<typeof CloseCasePanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const CheckMissing: Story = {
  name: 'うるう月の未確認日から担当確認へ',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = within(canvas.getByRole('list', { name: '日ごとの確認状況' }));
    await expect(list.getAllByRole('listitem')).toHaveLength(29);
    await userEvent.click(canvas.getByRole('button', { name: '未確認のみ 2日' }));
    await expect(list.getAllByRole('listitem')).toHaveLength(2);
    await expect(canvas.getByRole('link', { name: 'この日の担当審査を開く' })).toHaveAttribute('href',
      '/app/attendance-v2/initial-reviews/workbench?month=2028-02&workDate=2028-02-02&closing=' + id);
    await expect(canvas.getByRole('link', { name: '担当の確認票一覧に戻る' }))
      .toHaveAttribute('href', '/app/attendance-v2/admin/closing/inbox');
    await expect(canvas.getByRole('link', { name: /次の未確認日/ })).toHaveAttribute('href',
      '/app/attendance-v2/admin/closing/approved-month/' + id + '?month=2028-02&checkDay=2028-02-29#closing-day-review');
    await expect(canvas.getByText(/初回提出 12件、訂正 8件/)).toHaveTextContent('担当一覧で続きを確認できます');
    await expect(canvas.queryByLabelText(/現在のパスワード/)).toBeNull();
  },
};

export const StartMissing: Story = {
  name: '最初の未確認日を探す',
  args: { navigation: closeNavigation(id, view, { month: '2028-02' }, 'synthetic', null, null, undefined) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('link', { name: /最初の未確認日へ（2028-02-02の担当確認先）/ })).toHaveAttribute('href',
      '/app/attendance-v2/admin/closing/approved-month/' + id + '?month=2028-02&checkDay=2028-02-02#closing-day-review');
    await userEvent.click(canvas.getByRole('button', { name: '勤務確認済み 27日' }));
    await expect(canvas.getAllByRole('listitem')).toHaveLength(27);
    await expect(canvas.getByText('確認済み実働合計：未確定')).toBeVisible();
    await expect(canvas.getByText(/締め・支払の期日は確認票の有効期限とは別/)).toBeVisible();
    await expect(canvas.queryByLabelText(/現在のパスワード/)).toBeNull();
  },
};

export const VisitReview: Story = {
  name: '手入力の審査権限とは別に訪問申告の確認へ',
  args: { navigation: closeNavigation(id, view, { checkDay: selected }, 'synthetic', null, null, undefined, Date.now(), selected) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('link', { name: 'この日の訪問勤務の確認を開く' }))
      .toHaveAttribute('href', '/app/attendance-v2/admin/visit-duty?date=2028-02-02');
    await expect(canvas.queryByRole('link', { name: 'この日の担当審査を開く' })).toBeNull();
    await expect(canvas.getByText(/対象職員の案件があるとは限りません/)).toBeVisible();
  },
};

export const MissingDayAtZoom: Story = {
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole('link', { name: '次の未確認日へ（2028-02-29の担当確認先）' });
    const group = link.parentElement!;
    const root = group.ownerDocument.documentElement;
    const initial = root.style.fontSize;
    try {
      for (const width of [320, 360, 390]) {
        group.style.width = (width - 64) + 'px';
        for (const zoom of [100, 200]) {
          root.style.fontSize = zoom + '%';
          await expect(link.scrollWidth).toBeLessThanOrEqual(link.clientWidth);
          await expect(group.scrollWidth).toBeLessThanOrEqual(group.clientWidth);
        }
      }
      let selected = '';
      link.addEventListener('click', event => {
        event.preventDefault();
        selected = link.getAttribute('href') ?? '';
      }, { once: true });
      link.focus();
      await userEvent.tab({ shift: true });
      await userEvent.tab();
      await expect(link).toHaveFocus();
      await userEvent.keyboard('{Enter}');
      await expect(selected).toContain('checkDay=2028-02-29#closing-day-review');
    } finally {
      root.style.fontSize = initial;
      group.style.width = '';
    }
  },
};
