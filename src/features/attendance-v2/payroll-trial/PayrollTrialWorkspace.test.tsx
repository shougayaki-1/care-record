// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PayrollTrialWorkspace } from './PayrollTrialWorkspace';
import { loadPayrollTrialPreview, type PayrollTrialAdapters, type PayrollTrialSelection } from './loadPayrollTrialPreview';

vi.mock('server-only', () => ({}));
afterEach(cleanup);

type Access = NonNullable<Awaited<ReturnType<PayrollTrialAdapters['resolveCurrentTrialAccess']>>>;
type Snapshot = NonNullable<Awaited<ReturnType<PayrollTrialAdapters['readFinalizedTrialInput']>>>;

const scope = {
  workspaceId: 'fixture-workspace', officeId: 'fixture-office', workerId: 'fixture-worker', jstMonth: '2031-09',
};
const selection: PayrollTrialSelection = { actorKey: 'fixture-actor', scope };
const pins = {
  finalizedSnapshot: 'fixture-finalized', actual: 'fixture-actual', baselineRate: 'fixture-baseline',
  proposalRate: 'fixture-proposal', schedule: 'fixture-schedule',
};
const access = {
  selection, mode: 'comparison', modeVersion: 7, resultVersion: 10, grantVersion: 4, pins,
  actor: { active: true, officeMembership: true, grants: ['simulate'] },
  target: { tenantMatches: true, sameOffice: true, isSelf: false },
} satisfies Access;
const cutoff = Date.parse('2031-09-15T09:00:00+09:00') / 1000;
const snapshot = {
  state: 'finalized_attendance', snapshotRevision: pins.finalizedSnapshot, resultVersion: 10,
  input: {
    scope,
    confirmedActual: { scope, revision: pins.actual, kind: 'confirmed_actual', coverage: 'complete', paidSeconds: 36000, asOfEpochSecond: cutoff },
    baseline: { scope, revision: pins.baselineRate, hourlyYen: 1500 },
    proposal: { scope, revision: pins.proposalRate, hourlyYen: 1600 },
    scheduledRemainder: {
      scope, revision: pins.schedule, kind: 'scheduled_remainder', coverage: 'complete', paidSeconds: 7200,
      startsAtEpochSecond: cutoff, actualRevision: pins.actual,
    },
  },
} satisfies Snapshot;

function adaptersFor(current: Access | null = access, found: Snapshot | null = snapshot, later: Access | null = current) {
  return {
    resolveCurrentTrialAccess: vi.fn<PayrollTrialAdapters['resolveCurrentTrialAccess']>()
      .mockResolvedValueOnce(current).mockResolvedValueOnce(later),
    readFinalizedTrialInput: vi.fn<PayrollTrialAdapters['readFinalizedTrialInput']>().mockResolvedValue(found),
  };
}

describe('PayrollTrialWorkspace (#304, authenticated admin adapter contract only)', () => {
  it('defaults unavailable without inspecting the scope or using a fallback reader', async () => {
    const neverRead = { get actorKey(): never { throw new Error('scope should not be inspected'); }, scope };
    render(await PayrollTrialWorkspace({ selection: neverRead }));
    expect(screen.getByRole('status').textContent).toContain('給与の試算は表示できません');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it.each([
    { mode: undefined }, { mode: 'off' }, { mode: 'normal-stop' }, { mode: 'emergency-stop' },
    { actor: { ...access.actor, grants: ['view-own', 'view-employer-total', 'configure'] } },
    { target: { ...access.target, sameOffice: false } },
    { selection: { ...selection, scope: { ...scope, workerId: 'other-worker' } } },
  ] satisfies Partial<Access>[])('requires a dedicated active same-office trial grant: %o', async (patch) => {
    const adapters = adaptersFor({ ...access, ...patch });
    expect(await loadPayrollTrialPreview(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.readFinalizedTrialInput).not.toHaveBeenCalled();
  });

  it.each([
    { mode: 'emergency-stop' }, { modeVersion: 8 }, { resultVersion: 11 }, { grantVersion: 5 },
    { actor: { ...access.actor, active: false } }, { pins: { ...pins, baselineRate: 'new-baseline' } },
    { selection: { ...selection, scope: { ...scope, officeId: 'new-office' } } },
  ] satisfies Partial<Access>[])('does not publish a result if the gate changes during the read: %o', async (patch) => {
    const adapters = adaptersFor(access, snapshot, { ...access, ...patch });
    expect(await loadPayrollTrialPreview(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.readFinalizedTrialInput).toHaveBeenCalledWith(selection, pins.finalizedSnapshot);
  });

  it.each([
    null,
    { ...snapshot, snapshotRevision: 'old-finalized' },
    { ...snapshot, resultVersion: 9 },
    { ...snapshot, input: { ...snapshot.input, proposal: { ...snapshot.input.proposal, revision: 'old-proposal' } } },
    { ...snapshot, input: { ...snapshot.input, scope: { ...scope, workerId: 'other-worker' } } },
    { ...snapshot, input: { ...snapshot.input, confirmedActual: { ...snapshot.input.confirmedActual, coverage: 'incomplete' } } },
  ] satisfies (Snapshot | null)[])('returns no money for incomplete or mismatched source evidence: %#', async (input) => {
    const adapters = adaptersFor(access, input);
    expect(await loadPayrollTrialPreview(selection, adapters)).toEqual({ state: 'held' });
    expect(adapters.resolveCurrentTrialAccess).toHaveBeenCalledTimes(2);
  });

  it('rechecks admission even when the finalized snapshot cannot be found, and hides internal errors', async () => {
    expect(await loadPayrollTrialPreview(selection, adaptersFor(access, null, null))).toEqual({ state: 'unavailable' });
    const adapters = adaptersFor();
    adapters.readFinalizedTrialInput.mockRejectedValue(new Error('private adapter error'));
    expect(await loadPayrollTrialPreview(selection, adapters)).toEqual({ state: 'unavailable' });
  });

  it('renders the confirmed +1000 yen difference separately from two remaining hours and the combined estimate', async () => {
    const adapters = adaptersFor();
    render(await PayrollTrialWorkspace({ selection, adapters }));
    const table = within(screen.getByRole('table', { name: '基本給試算の内訳' }));
    const readRow = (title: string) => within(table.getByRole('rowheader', { name: title }).closest('tr')!)
      .getAllByRole('cell').map((cell) => cell.textContent);
    expect(readRow('確定実績分')).toEqual(['10時間0分', '15,000円', '16,000円', '1,000円']);
    expect(readRow('残りの予定分（見込み）')).toEqual(['2時間0分', '3,000円', '3,200円', '200円']);
    expect(readRow('月の見込み（確定実績＋残りの予定）')).toEqual(['12時間0分', '18,000円', '19,200円', '1,200円']);
    expect(screen.getByText(/正式な給与額の確定、出力・送信は行いません/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(adapters.resolveCurrentTrialAccess).toHaveBeenCalledTimes(2);
  });

  it('serializes exact figures without releasing source or worker IDs; an absent plan is not a zero forecast', async () => {
    const noSchedule = { ...access, pins: { ...pins, schedule: null } };
    const noRemainder = { ...snapshot, input: { ...snapshot.input, scheduledRemainder: undefined } };
    const view = await loadPayrollTrialPreview(selection, adaptersFor(noSchedule, noRemainder));
    expect(view).toMatchObject({ state: 'trial', actual: { difference: '3600000' }, forecast: null });
    expect(JSON.stringify(view)).not.toContain('fixture-');
    render(await PayrollTrialWorkspace({ selection, adapters: adaptersFor(noSchedule, noRemainder) }));
    expect(screen.queryByRole('rowheader', { name: /見込み/ })).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('月の見込みは表示しません');
  });

  it('does not round incomplete yen or silently replace a stale remaining schedule', async () => {
    const mismatched = { ...snapshot, input: {
      ...snapshot.input, scheduledRemainder: { ...snapshot.input.scheduledRemainder, revision: 'stale-schedule' },
    } };
    expect(await loadPayrollTrialPreview(selection, adaptersFor(access, mismatched))).toEqual({ state: 'held' });
    const noSchedule = { ...access, pins: { ...pins, schedule: null } };
    const oneSecond = { ...snapshot, input: {
      ...snapshot.input, scheduledRemainder: undefined,
      confirmedActual: { ...snapshot.input.confirmedActual, paidSeconds: 1 },
      baseline: { ...snapshot.input.baseline, hourlyYen: 1 },
      proposal: { ...snapshot.input.proposal, hourlyYen: 0 },
    } };
    render(await PayrollTrialWorkspace({ selection, adapters: adaptersFor(noSchedule, oneSecond) }));
    expect(screen.getByText('−1/3600円')).toBeTruthy();
  });
});
