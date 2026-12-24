import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { ManualGrantCaseScreen, type ConfirmManualGrantCaseAction } from './ManualGrantCaseScreen';
import type { ManualGrantView } from './manualGrantCaseWeb';

const meta = {
  title: 'Attendance V2/本人の初回勤怠提出権限の確認',
  component: ManualGrantCaseScreen,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ManualGrantCaseScreen>;
export default meta;
type Story = StoryObj<typeof meta>;

const view = {
  stage: 'review', operation: 'issue', officeLabel: '合成事業所', workerLabel: '合成本人',
  scopeFrom: '2027-01-01', scopeUntil: '2027-02-01',
  expiresAt: '2026-12-28T03:00:00Z', canReauthenticateWithPassword: true,
} satisfies ManualGrantView;

const review = fn<ConfirmManualGrantCaseAction>(async () => 'confirmed');
export const ReviewDoesNotGrant: Story = {
  args: { view, confirmAction: review },
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    await expect(view.getByText('合成事業所')).toBeVisible();
    await expect(view.getByText('合成本人')).toBeVisible();
    await expect(view.queryByRole('button', { name: '本人確認して提出権限を付与' })).not.toBeInTheDocument();
    await userEvent.type(view.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(view.getByRole('button', { name: '本人確認して確認を記録' }));
    await expect(await view.findByRole('status')).toHaveTextContent('権限はまだ変更されていません');
    await expect(view.queryByRole('button')).not.toBeInTheDocument();
  },
};

const revoke = fn<ConfirmManualGrantCaseAction>(async () => 'applied');
export const RemoveAtNarrowWidth: Story = {
  args: { view: { ...view, stage: 'apply', operation: 'revoke' }, confirmAction: revoke },
  decorators: [(Story) => <div style={{ width: 325, maxWidth: '100%' }}><Story /></div>],
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    const button = view.getByRole('button', { name: '本人確認して提出権限を取り消す' });
    await expect(button).toBeVisible();
    await expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(canvasElement.getBoundingClientRect().left + 325);
    await expect(view.queryByRole('button', { name: '本人確認して確認を記録' })).not.toBeInTheDocument();
    await userEvent.type(view.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(button);
    await expect(await view.findByRole('status')).toHaveTextContent('提出権限を取り消しました');
  },
};

const uncertain = fn<ConfirmManualGrantCaseAction>(async () => 'unknown');
export const ResultUnknownHasNoReplay: Story = {
  args: { view: { ...view, stage: 'apply' }, confirmAction: uncertain },
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    await userEvent.type(view.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(view.getByRole('button', { name: '本人確認して提出権限を付与' }));
    await expect(await view.findByRole('alert')).toHaveTextContent('同じ操作を繰り返さず');
    await expect(view.queryByRole('button')).not.toBeInTheDocument();
    await expect(uncertain).toHaveBeenCalledTimes(1);
  },
};
