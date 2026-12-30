import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { PunchSyncReadback } from './PunchSyncReadback';
import { createPunchSyncLedger, reconcilePunchSync, type PunchSyncLedger } from './offlinePunchReconciliation';
import { projectPunchSyncReadback } from './projectPunchSyncReadback';

const scope = { workspaceId: 'synthetic-workspace', workerId: 'synthetic-worker' };
const nine = Date.UTC(2027, 0, 1, 0);
const ten = Date.UTC(2027, 0, 1, 1);
type Command = Parameters<typeof reconcilePunchSync>[1];
function steps(ledger: PunchSyncLedger, commands: Command[]) {
  return commands.reduce((current, command) => reconcilePunchSync(current, command).ledger, ledger);
}
const ackPunch = { eventId: 'sample-1', kind: 'clock_in', occurredAtMs: nine } as const;
const ack: Command = { scope, action: 'acknowledge', punch: ackPunch, attempt: 2,
  originalRecordId: 'sample-original-1', syncedAtMs: ten };
const acknowledged = steps(createPunchSyncLedger(scope), [
  { scope, action: 'enqueue', punch: ackPunch },
  { scope, action: 'begin_attempt', eventId: ackPunch.eventId, expectedAttempt: 0 },
  { scope, action: 'mark_failed', eventId: ackPunch.eventId, attempt: 1, outcome: 'uncertain' },
  { scope, action: 'begin_attempt', eventId: ackPunch.eventId, expectedAttempt: 1 }, ack, ack,
]);

const meta = { title: 'Attendance V2/Punch sync readback (synthetic only)', component: PunchSyncReadback,
  args: { view: projectPunchSyncReadback(acknowledged) } } satisfies Meta<typeof PunchSyncReadback>;
export default meta;
type Story = StoryObj<typeof meta>;

export const X09RepeatedReceipt: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByRole('listitem')).toHaveLength(1);
    await expect(canvas.getByText('受付応答あり')).toBeVisible();
    await expect(canvas.getByText('打刻時刻（日本時間）：2027/01/01 09:00:00')).toBeVisible();
    await expect(canvas.getByText('初回受付時刻（日本時間）：2027/01/01 10:00:00')).toBeVisible();
    await expect(canvas.queryByRole('button')).toBeNull();
  },
};
const queued = { eventId: 'sample-2', kind: 'clock_out', occurredAtMs: ten } as const;
const flying = { ...queued, eventId: 'sample-3' };
const uncertain = { ...queued, eventId: 'sample-4' };
const held = { ...queued, eventId: 'sample-5' };
const backwards = { ...queued, eventId: 'sample-6' };
const mixed = steps(acknowledged, [
  { scope, action: 'enqueue', punch: queued },
  { scope, action: 'enqueue', punch: flying },
  { scope, action: 'begin_attempt', eventId: flying.eventId, expectedAttempt: 0 },
  { scope, action: 'enqueue', punch: uncertain },
  { scope, action: 'begin_attempt', eventId: uncertain.eventId, expectedAttempt: 0 },
  { scope, action: 'mark_failed', eventId: uncertain.eventId, attempt: 1, outcome: 'uncertain' },
  { scope, action: 'enqueue', punch: held },
  { scope, action: 'begin_attempt', eventId: held.eventId, expectedAttempt: 0 },
  { scope, action: 'mark_failed', eventId: held.eventId, attempt: 1, outcome: 'manual_review' },
  { scope, action: 'enqueue', punch: backwards },
  { scope, action: 'begin_attempt', eventId: backwards.eventId, expectedAttempt: 0 },
  { scope, action: 'acknowledge', punch: backwards, attempt: 1, originalRecordId: 'sample-original-6', syncedAtMs: ten - 1000 },
]);
export const States: Story = {
  args: { view: projectPunchSyncReadback(mixed) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const label of ['未同期', '同期処理中', '同期結果不明', '確認待ち']) await expect(canvas.getByText(label)).toBeVisible();
    await expect(canvas.getByText(/打刻時刻より受付時刻が早い/)).toBeVisible();
    await expect(canvas.queryByRole('button')).toBeNull();
  },
};
export const NotAvailable: Story = { args: { view: projectPunchSyncReadback(null) } };
export const EmptySnapshot: Story = { args: { view: projectPunchSyncReadback(createPunchSyncLedger(scope)) } };
