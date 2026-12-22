import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { CorrectionReviewPanel } from './CorrectionReviewPanel';

const meta = {
  component: CorrectionReviewPanel,
  title: 'Attendance V2/訂正案の確認',
  args: {
    record: {
      reviewKey: 'c1',
      expectedRevision: 'fixture-v2',
      state: 'pending',
      evidence: 'complete',
      subjectLabel: 'テスト職員A',
      workDate: '2026-12-20',
      previousApprovedSeconds: 7200,
      proposedSeconds: 3600,
      reason: '終了時刻を確認し、訂正を申請しました。',
    },
  },
} satisfies Meta<typeof CorrectionReviewPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ReadOnly: Story = {};
export const AwaitingEvidence: Story = {
  args: { record: { ...meta.args.record, evidence: 'incomplete', proposedSeconds: null } },
};
