import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { IdentityOnboardingCaseDetail, IdentityOnboardingCaseList } from './IdentityOnboardingCases';

const meta = {
  title: 'Attendance V2/初期設定の本人確認票',
  component: IdentityOnboardingCaseList,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof IdentityOnboardingCaseList>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ProtectedSheet: Story = {
  args: {
    cases: [{
      candidate: { caseCode: 'CR-FIXTURE-01', expiresAt: '2027-01-01T00:00:00Z', state: 'start' },
      startAction: async () => 'prepared',
    }],
  },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('heading', { name: /CR-FIXTURE-01/ })).toBeVisible();
    await expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'この確認票の確認を開始' }));
    await expect(await screen.findByRole('status')).toHaveTextContent('初期登録はまだ行っていません');
  },
};

export const IndependentIdentityReview: Story = {
  args: { cases: [] },
  render: () => <IdentityOnboardingCaseDetail view={{
    purpose: 'review', caseCode: 'CR-FIXTURE-01', expiresAt: '2027-01-01T00:00:00Z', issuerValidUntil: '2027-04-01',
    periods: [
      { role: 'registrar', from: '2027-01-01', until: '2027-04-01' },
      { role: 'reviewer', from: '2027-01-01', until: null },
      { role: 'signer', from: '2027-01-01', until: null },
    ],
  }} confirmAction={async () => 'confirmed'} />,
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByText('独立確認者の適用期間')).toBeVisible();
    await expect(screen.getByText('雇用主側の署名者の適用期間')).toBeVisible();
    await userEvent.type(screen.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(screen.getByRole('button', { name: '本人確認して独立確認を記録' }));
    await expect(await screen.findByRole('status')).toHaveTextContent('まだ初期登録は行っていません');
    await expect(screen.queryByRole('button')).not.toBeInTheDocument();
  },
};
