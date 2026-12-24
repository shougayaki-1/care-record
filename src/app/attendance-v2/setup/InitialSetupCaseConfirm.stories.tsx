import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { InitialSetupCaseConfirm } from './InitialSetupCaseConfirm';
import { InitialSetupCaseView, type InitialSetupCaseSummary } from './InitialSetupCaseView';

const mark = {
  kind: 'responsible', stage: 'review', employerLabel: '合成雇用主', officeLabel: '合成事業所',
  subjectLabel: '合成の責任者候補', effectivePeriod: { from: '2027-01-01', until: '2027-04-01' },
  deadlineAt: '2026-12-31T15:29:15.000Z',
} satisfies InitialSetupCaseSummary;

const meta = {
  title: 'Attendance V2/初期設定専用',
  component: InitialSetupCaseConfirm,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof InitialSetupCaseConfirm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const IndependentReview: Story = {
  args: { summary: mark, confirmAction: async () => 'confirmed' },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(screen.getByRole('button', { name: '本人確認して確認結果を記録' }));
    await expect(await screen.findByRole('status')).toHaveTextContent('まだ初期登録は行っていません');
  },
};

export const RegistrationDoesNotActivateOperations: Story = {
  args: { summary: { ...mark, stage: 'register' }, confirmAction: async () => 'registered' },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await userEvent.type(screen.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(screen.getByRole('button', { name: '本人確認して初期設定を登録' }));
    await expect(await screen.findByRole('status')).toHaveTextContent('これだけで運用は開始しません');
    await expect(screen.queryByRole('link')).not.toBeInTheDocument();
  },
};

export const MissingEvidence: Story = {
  args: { summary: mark, confirmAction: async () => 'held' },
  render: () => <InitialSetupCaseView outcome="held" />,
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('alert')).toHaveTextContent('確認に必要な根拠が揃っていません');
    await expect(screen.queryByRole('button')).not.toBeInTheDocument();
  },
};
