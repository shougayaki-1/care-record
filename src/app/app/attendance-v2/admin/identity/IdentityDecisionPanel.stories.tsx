import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { IdentityDecisionPanel } from './IdentityDecisionPanel';

const meta = {
  title: 'Attendance V2/本人・配属設定の確認',
  component: IdentityDecisionPanel,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof IdentityDecisionPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Register: Story = {
  args: {
    decision: {
      operation: 'register', legacyStaffDisplay: '合成職員・北事業所',
      effectiveFrom: '2027-01-01', effectiveUntil: '2027-04-01',
    },
    applyAction: async () => 'applied',
  },
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    await expect(view.getByRole('heading', { name: '勤怠V2の本人紐付けを登録' })).toBeVisible();
    await expect(view.getByText(/の前日まで/)).toBeVisible();
    await userEvent.type(view.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(view.getByRole('button', { name: '本人確認して本人紐付けを反映' }));
    await expect(await view.findByRole('status')).toHaveTextContent('確認した本人紐付けを反映しました');
    await expect(view.queryByRole('button')).not.toBeInTheDocument();
  },
};

export const RebindResultUnconfirmed: Story = {
  args: {
    decision: {
      operation: 'rebind', legacyStaffDisplay: '紐付け変更の表示を確認するための合成職員名',
      effectiveFrom: '2027-01-01', effectiveUntil: null,
    },
    applyAction: async () => 'unknown',
  },
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    await userEvent.type(view.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(view.getByRole('button', { name: '本人確認して本人紐付けを反映' }));
    await expect(await view.findByRole('alert')).toHaveTextContent('同じ操作を再実行せず');
    await expect(view.queryByRole('button')).not.toBeInTheDocument();
  },
};

export const ReadOnlyWithoutPassword: Story = {
  args: {
    decision: { operation: 'register', legacyStaffDisplay: '合成職員・北事業所', effectiveFrom: '2027-01-01', effectiveUntil: null },
  },
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    await expect(view.getByRole('alert')).toHaveTextContent('内容の確認のみ');
    await expect(view.queryByLabelText(/^現在のパスワード/)).not.toBeInTheDocument();
  },
};
