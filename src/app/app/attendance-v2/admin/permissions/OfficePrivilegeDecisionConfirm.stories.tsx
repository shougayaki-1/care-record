import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { OfficePrivilegeDecisionConfirm } from './OfficePrivilegeDecisionConfirm';
import type { OfficePrivilegeDecisionView } from './OfficePrivilegeDecisionPanel';

const meta = {
  title: 'Attendance V2/専用権限設定の本人確認',
  component: OfficePrivilegeDecisionConfirm,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof OfficePrivilegeDecisionConfirm>;

export default meta;
type Story = StoryObj<typeof meta>;

const review = {
  action: 'issue', permission: 'read-office-settings',
  employerLabel: '合成雇用主', officeLabel: '合成北事業所', recipientLabel: '合成担当者',
  scopeFrom: '2027-01-01', scopeUntil: '2027-02-01', validFrom: '2027-03-01', validUntil: '2027-04-01',
  reviewExpiresAt: '2026-12-31T15:29:15.000Z',
} satisfies OfficePrivilegeDecisionView;

export const ConfirmAfterPassword: Story = {
  args: { review, confirmAction: async () => 'applied' },
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    await expect(view.getByText('合成担当者')).toBeVisible();
    await userEvent.type(view.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(view.getByRole('button', { name: '本人確認して専用権限の設定を反映' }));
    await expect(await view.findByRole('status')).toHaveTextContent('確認した設定を反映しました');
    await expect(view.queryByText('合成担当者')).not.toBeInTheDocument();
    await expect(view.queryByRole('button')).not.toBeInTheDocument();
  },
};

export const UnconfirmedDoNotReplay: Story = {
  args: { review, confirmAction: async () => 'unknown' },
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    await userEvent.type(view.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(view.getByRole('button', { name: '本人確認して専用権限の設定を反映' }));
    await expect(await view.findByRole('alert')).toHaveTextContent('同じ操作を再実行せず');
    await expect(view.queryByRole('button')).not.toBeInTheDocument();
  },
};
