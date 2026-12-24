import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { OfficeGrantCaseScreen, type ConfirmOfficeGrantCaseAction } from './OfficeGrantCaseScreen';
import type { OfficeGrantCaseView } from './officeGrantCaseWeb';

const meta = {
  title: 'Attendance V2/事業所の設定権限',
  component: OfficeGrantCaseScreen,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof OfficeGrantCaseScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

const view = {
  action: 'issue', permission: 'read-office-settings', stage: 'review',
  recipientLabel: '合成職員', officeId: '21000000-5000-4000-8000-000000000001',
  scopeFrom: '2027-01-01', scopeUntil: '2027-02-01', validFrom: '2026-12-20', validUntil: '2027-03-01',
  expiresAt: '2026-12-28T03:00:00Z', canReauthenticateWithPassword: true,
} satisfies OfficeGrantCaseView;
const confirm = fn<ConfirmOfficeGrantCaseAction>(async () => 'confirmed');

export const ConfirmWithoutApplying: Story = {
  args: { view, confirmAction: confirm },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('heading', { name: '設定閲覧権限の付与' })).toBeVisible();
    await expect(screen.getByText('合成職員')).toBeVisible();
    await expect(screen.queryByRole('button', { name: '本人確認して権限を反映' })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(screen.getByRole('button', { name: '本人確認して確認を記録' }));
    await expect(await screen.findByRole('status')).toHaveTextContent('権限はまだ変更されていません');
    await expect(screen.queryByRole('button')).not.toBeInTheDocument();
  },
};

const revoke = fn<ConfirmOfficeGrantCaseAction>(async () => 'applied');
export const ApplyOrRevokeAtNarrowWidth: Story = {
  args: {
    view: { ...view, stage: 'apply', action: 'revoke-grant', permission: 'configure-office-settings' },
    confirmAction: revoke,
  },
  decorators: [(Story) => <div style={{ width: 325, maxWidth: '100%' }}><Story /></div>],
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    const heading = screen.getByRole('heading', { name: '設定変更権限の取り消し' });
    const button = screen.getByRole('button', { name: '本人確認して権限を反映' });
    await expect(heading).toBeVisible();
    await expect(button).toBeVisible();
    await expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(canvasElement.getBoundingClientRect().left + 325);
    await expect(screen.queryByRole('button', { name: '本人確認して確認を記録' })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(button);
    await expect(await screen.findByRole('status')).toHaveTextContent('設定変更権限の取り消しを反映しました');
  },
};

const uncertain = fn<ConfirmOfficeGrantCaseAction>(async () => 'unknown');
export const UnknownDoesNotOfferRetry: Story = {
  args: { view, confirmAction: uncertain },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await userEvent.type(screen.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(screen.getByRole('button', { name: '本人確認して確認を記録' }));
    await expect(await screen.findByRole('alert')).toHaveTextContent('同じ操作をやり直さず');
    await expect(screen.queryByRole('button')).not.toBeInTheDocument();
    await expect(uncertain).toHaveBeenCalledTimes(1);
  },
};
