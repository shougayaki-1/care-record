import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { ManualInitialReviewView } from './ManualInitialReviewView';
import { ManualCorrectionPanel } from '../ManualCorrectionPanel';
import type { ManualCorrectionView } from '../manualRevisionContract';

const day = '2028-02-29';
const detail = '/app/attendance-v2/initial-reviews/31100000-0000-4000-8000-000000000001';
const query = '?returnMonth=2028-02&returnDay=' + day + '&returnKind=correction';
const initialReviewHref = detail + query;
const href = detail + '/revision' + query;
const back = '/app/attendance-v2/initial-reviews/workbench?month=2028-02&workDate=' + day + '&kind=correction';
const view: ManualCorrectionView = {
  workDate: day, workerLabel: '合成職員', state: 'remanded', reason: '合成理由',
  canReview: false, canSubmit: false, canWithdraw: false, heldForReseal: false,
  previousApprovedSeconds: 7200, proposedSeconds: 3600,
  rows: [{ kind: 'work', from: '09:00:00', until: '10:00:00' }],
};

const meta = {
  title: 'Attendance V2/管理者の本人提出・訂正の確認導線',
  component: ManualInitialReviewView,
  args: {
    record: { workDate: day, workerLabel: '合成職員', decisionState: 'remanded', workedSeconds: 3600, intervals: view.rows },
    readbackHref: initialReviewHref, revisionHref: href, backHref: back,
  },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ManualInitialReviewView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const InitialReadback: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const after = within(canvas.getByRole('region', { name: '提出後の訂正の確認' }));
    await expect(after.getByRole('link', { name: '提出後の訂正を確認' })).toHaveAttribute('href', href);
    await expect(canvas.getByRole('link', { name: '担当案件一覧へ戻る' })).toHaveAttribute('href', back);
  },
};

const readOnlyNoOperation = async () => 'held' as const;

export const ApprovedCorrectionReadback: Story = {
  render: () => <ManualCorrectionPanel view={{ ...view, state: 'approved' }} action={readOnlyNoOperation}
    href={href} back={back} initialReviewHref={initialReviewHref} backLabel="担当案件一覧へ戻る" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('link', { name: '現在の訂正状況を確認' })).toHaveAttribute('href', href);
    await expect(canvas.getByRole('link', { name: '元の本人提出の確認へ戻る' })).toHaveAttribute('href', initialReviewHref);
    await expect(canvas.getByRole('link', { name: '担当案件一覧へ戻る' })).toHaveAttribute('href', back);
  },
};
