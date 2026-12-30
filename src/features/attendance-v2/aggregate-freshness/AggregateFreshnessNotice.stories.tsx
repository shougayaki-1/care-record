import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { AggregateFreshnessNotice } from './AggregateFreshnessNotice';
import { calculationFreshnessPresentation, sourceFreshnessPresentation } from './aggregateFreshnessPresentation';
import { assessRecalculationReadiness } from '@/lib/attendance/recalculation/contract';

const frame = { targetKey: 'fictional-month', version: { input: 'input-1', rule: 'rule-1', calculation: 'calc-1', output: 'out-1', stateEpoch: 'state-1' },
  requiredKeys: ['synthetic-work', 'synthetic-week'], evidence: [
    { key: 'synthetic-work', kind: 'complete', revision: 'work-1' }, { key: 'synthetic-week', kind: 'complete', revision: 'week-1' },
  ] } as const;
const changed = { ...frame, version: { ...frame.version, input: 'input-2' } };
const project = (status: 'running' | 'failed') => calculationFreshnessPresentation(assessRecalculationReadiness({
  mode: 'formal', current: changed, candidate: { snapshot: frame, purpose: 'formal', status },
}));
const meta = { title: 'Attendance V2/Aggregate freshness notice', component: AggregateFreshnessNotice,
  args: { view: sourceFreshnessPresentation('unchanged') } } satisfies Meta<typeof AggregateFreshnessNotice>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SourceChecked: Story = { play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByText(/表示元の変更はありませんでした/)).toBeVisible();
  await expect(canvas.getByText(/集計の最新性は確認していません/)).toBeVisible();
} };
export const SourceChanged: Story = { args: { view: sourceFreshnessPresentation('changed') }, play: async ({ canvasElement }) => {
  await expect(within(canvasElement).getByText(/再計算の進行状況は未確認/)).toBeVisible();
} };
export const SourceUnavailable: Story = { args: { view: sourceFreshnessPresentation('unavailable') }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByText(/表示元の状態を確認できません/)).toBeVisible();
  await expect(canvas.getByText(/未取得の情報は0件とみなさず/)).toBeVisible();
} };
export const PriorAndRunning: Story = { args: { view: project('running') }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByText(/以前の結果は最新値ではありません/)).toBeVisible();
  await expect(canvas.getByText(/再計算の待機・処理中/)).toBeVisible();
} };
export const PriorAndFailed: Story = { args: { view: project('failed') }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByText(/以前の結果は最新値ではありません/)).toBeVisible();
  await expect(canvas.getByText(/再計算に失敗/)).toBeVisible();
} };
export const MissingAndReadFailure: Story = { args: { view: calculationFreshnessPresentation(assessRecalculationReadiness({
  mode: 'formal', current: { ...frame, evidence: [{ key: 'synthetic-work', kind: 'missing' }, { key: 'synthetic-week', kind: 'read-failed' }] }, candidate: null,
})) }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByText(/必要な入力が欠損/)).toBeVisible();
  await expect(canvas.getByText(/必要な情報の取得に失敗/)).toBeVisible();
  await expect(canvas.getByText(/今回の算定候補は確認できません/)).toBeVisible();
  await expect(canvas.queryByRole('button')).toBeNull();
} };
export const ReviewCandidate: Story = { args: { view: calculationFreshnessPresentation(assessRecalculationReadiness({
  mode: 'formal', current: frame, candidate: { snapshot: frame, purpose: 'formal', status: 'complete' },
})) } };
export const ComparisonCandidate: Story = { args: { view: calculationFreshnessPresentation(assessRecalculationReadiness({
  mode: 'comparison', current: frame, candidate: { snapshot: frame, purpose: 'comparison', status: 'complete' },
})) } };
