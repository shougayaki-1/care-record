import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { OfficePrivilegeDecisionPanel, type OfficePrivilegeDecisionView } from './OfficePrivilegeDecisionPanel';

const meta = {
  title: 'Attendance V2/専用権限設定の確認',
  component: OfficePrivilegeDecisionPanel,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof OfficePrivilegeDecisionPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

const decision = {
  action: 'issue', permission: 'read-office-settings',
  employerLabel: '合成雇用主', officeLabel: '合成北事業所', recipientLabel: '合成担当者',
  scopeFrom: '2027-01-01', scopeUntil: '2027-02-01', validFrom: '2027-03-01', validUntil: '2027-04-01',
  reviewExpiresAt: '2026-12-31T15:29:15.000Z',
} satisfies OfficePrivilegeDecisionView;

export const SettingsOnly: Story = {
  args: { review: decision, outcome: 'review' },
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    await expect(view.getByRole('heading', { name: '事業所の設定閲覧を許可' })).toBeVisible();
    await expect(view.getByText('事業所の非個人設定の閲覧')).toBeVisible();
    await expect(view.getByRole('alert')).toHaveTextContent('内容の確認のみ');
    await expect(view.queryByRole('button')).not.toBeInTheDocument();
  },
};
export const DelegationRevocation: Story = {
  args: {
    review: { ...decision, action: 'revoke-delegation' },
    outcome: 'review',
  },
};
export const Held: Story = { args: { outcome: 'held' } };
export const Unconfirmed: Story = { args: { outcome: 'unknown' } };
