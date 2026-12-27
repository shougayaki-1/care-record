import { describe, expect, it, vi } from 'vitest';
import { readSelfVerifiedActualsEntry, readSelfVerifiedActualsPage, readSelfVerifiedMonthEntry } from './selfVerifiedActualsWeb';

const now = new Date('2026-06-30T15:30:00.000Z');
const workspace = { actorId: 'actor-a', organizationId: 'org-a', sessionId: 'session-a' };
const admission = { month: '2026-06', modeVersion: 7, grantVersion: 111 };
const response = {
  status: 'available', month: '2026-06', asOf: '2026-07-01', selectedDate: null,
  days: Array.from({ length: 30 }, (_, i) => ({
    date: `2026-06-${String(i + 1).padStart(2, '0')}`, state: 'confirmed-nonwork', seconds: 0,
  })),
};

function ports() {
  return {
    permitted: vi.fn(() => true),
    readWorkspace: vi.fn(async () => workspace as typeof workspace | null),
    readAdmission: vi.fn(async (org: string, periodStart?: string) => {
      void org;
      void periodStart;
      return admission as unknown;
    }),
    readMonth: vi.fn(async (request: unknown) => {
      void request;
      return response as unknown;
    }),
  };
}

describe('owner-only verified attendance browser boundary', () => {
  it('stays invisible with the runtime OFF and never calls a backend', async () => {
    const test = ports();
    test.permitted.mockReturnValue(false);
    expect(await readSelfVerifiedActualsEntry(test)).toBe(false);
    expect(await readSelfVerifiedActualsPage({}, now, test)).toBeNull();
    expect(test.readWorkspace).not.toHaveBeenCalled();
    expect(test.readAdmission).not.toHaveBeenCalled();
    expect(test.readMonth).not.toHaveBeenCalled();
  });

  it('requires the exact independent admission and rechecks the same actor, org and session', async () => {
    const test = ports();
    expect(await readSelfVerifiedActualsEntry(test)).toBe(true);
    expect(test.readAdmission).toHaveBeenCalledWith('org-a');
    test.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, sessionId: 'session-b' });
    expect(await readSelfVerifiedActualsEntry(test)).toBe(false);
    const page = await readSelfVerifiedActualsPage({}, now, test);
    expect(page?.result).toMatchObject({ coveredMonth: true, verifiedSubtotalSeconds: 0, verifiedDayCount: 30 });
    expect(test.readMonth).toHaveBeenCalledWith({
      p_organization_id: 'org-a', p_period_start: '2026-06-01', p_mode_version: 7, p_grant_version: 111,
    });
  });

  it('refuses absence, excess fields or wrong-period matches without requesting actuals', async () => {
    for (const actual of [null, { ...admission, staffId: 'forbidden' }, { ...admission, modeVersion: -1 }, { ...admission, month: '2026-05' }]) {
      const test = ports();
      test.readAdmission.mockResolvedValue(actual);
      expect(await readSelfVerifiedActualsPage({ month: '2026-06' }, now, test)).toBeNull();
      expect(test.readMonth).not.toHaveBeenCalled();
    }
  });

  it('does not use a new authority, switched workspace or a late shutdown to authorize an old result', async () => {
    const grantChanged = ports();
    grantChanged.readAdmission.mockResolvedValueOnce(admission).mockResolvedValueOnce({ ...admission, grantVersion: 112 });
    expect(await readSelfVerifiedActualsPage({}, now, grantChanged)).toBeNull();
    const switched = ports();
    switched.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
      .mockResolvedValueOnce({ ...workspace, organizationId: 'org-b' });
    expect(await readSelfVerifiedActualsPage({}, now, switched)).toBeNull();
    const stopped = ports();
    stopped.readMonth.mockImplementationOnce(async () => {
      stopped.permitted.mockReturnValue(false);
      return response;
    });
    expect(await readSelfVerifiedActualsPage({}, now, stopped)).toBeNull();
    expect(stopped.readAdmission).toHaveBeenCalledTimes(1);
  });

  it('only links neighboring months with their own exact full-month admission', async () => {
    const denied = ports();
    const page = await readSelfVerifiedActualsPage({}, now, denied);
    expect(page?.month).toMatchObject({ previousMonth: null, nextMonth: null });
    expect(denied.readAdmission).toHaveBeenCalledWith('org-a', '2026-05-01');
    expect(denied.readAdmission).toHaveBeenCalledWith('org-a', '2026-07-01');
    expect(denied.readMonth).toHaveBeenCalledTimes(1);

    const granted = ports();
    granted.readAdmission.mockImplementation(async (org, periodStart) => {
      void org;
      if (periodStart === '2026-05-01') return { ...admission, month: '2026-05', grantVersion: 110 };
      if (periodStart === '2026-07-01') return { ...admission, month: '2026-07', modeVersion: 8 };
      return admission;
    });
    expect((await readSelfVerifiedActualsPage({}, now, granted))?.month).toMatchObject({
      previousMonth: '2026-05', nextMonth: null,
    });
    expect(granted.readMonth).toHaveBeenCalledTimes(1);
  });

  it('does not return a previously read month after its authority or feature changes while checking navigation', async () => {
    const revoked = ports();
    let currentRead = 0;
    revoked.readAdmission.mockImplementation(async (org, periodStart) => {
      void org;
      if (periodStart === '2026-05-01' || periodStart === '2026-07-01') return null;
      currentRead++;
      return currentRead === 3 ? null : admission;
    });
    expect(await readSelfVerifiedActualsPage({}, now, revoked)).toBeNull();
    const stopped = ports();
    stopped.readAdmission.mockImplementation(async (org, periodStart) => {
      void org;
      if (periodStart === '2026-05-01') stopped.permitted.mockReturnValue(false);
      return admission;
    });
    expect(await readSelfVerifiedActualsPage({}, now, stopped)).toBeNull();
  });

  it('rejects parameters for another organization, duplicate dates, and out-of-month requests', async () => {
    const test = ports();
    for (const query of [
      { org: 'org-b' }, { date: '2026-06-10' }, { month: ['2026-06', '2026-07'] },
      { month: '2026-06', date: ['2026-06-10', '2026-06-11'] }, { month: '2026-06', date: '2026-07-01' },
    ]) {
      expect(await readSelfVerifiedActualsPage(query, now, test)).toBeNull();
    }
    expect(test.readAdmission).not.toHaveBeenCalled();
    expect(test.readMonth).not.toHaveBeenCalled();
  });
});


describe('same-month self navigation admission (#306)', () => {
  it('reads only the exact month admission twice, never the actuals payload', async () => {
    const test = ports();
    expect(await readSelfVerifiedMonthEntry('2026-06', test)).toBe(true);
    expect(test.readAdmission.mock.calls).toEqual([['org-a','2026-06-01'],['org-a','2026-06-01']]);
    expect(test.readMonth).not.toHaveBeenCalled();
  });
  it('does not probe an OFF switch or an invalid month', async () => {
    const test = ports();
    test.permitted.mockReturnValue(false);
    expect(await readSelfVerifiedMonthEntry('2026-06', test)).toBe(false);
    test.permitted.mockReturnValue(true);
    for (const month of ['2026-6','9999-12','2026-06\n','other']) expect(await readSelfVerifiedMonthEntry(month,test)).toBe(false);
    expect(test.readWorkspace).not.toHaveBeenCalled();
    expect(test.readAdmission).not.toHaveBeenCalled();
  });
  it('hides navigation on denied, malformed, another month or changed grant/mode', async () => {
    for (const reply of [null, {...admission, staffId:'other'}, {...admission, month:'2026-07'},
      {...admission, modeVersion:8}, {...admission, grantVersion:112}]) {
      const test = ports();
      test.readAdmission.mockResolvedValueOnce(admission).mockResolvedValueOnce(reply);
      expect(await readSelfVerifiedMonthEntry('2026-06',test)).toBe(false);
      expect(test.readMonth).not.toHaveBeenCalled();
    }
  });
  it('rejects actor, organization, session changes and late OFF', async () => {
    for (const changed of [{...workspace,actorId:'actor-b'},{...workspace,organizationId:'org-b'},
      {...workspace,sessionId:'session-b'},null]) {
      const test = ports();
      test.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace).mockResolvedValueOnce(changed);
      expect(await readSelfVerifiedMonthEntry('2026-06',test)).toBe(false);
    }
    const test = ports();
    test.readAdmission.mockResolvedValueOnce(admission).mockImplementationOnce(async () => {
      test.permitted.mockReturnValue(false); return admission;
    });
    expect(await readSelfVerifiedMonthEntry('2026-06',test)).toBe(false);
  });
});

describe('visit-only day handoff', () => {
  const date = '2026-06-01';
  const query = { month: admission.month, date };
  function visitPorts() {
    const test = ports();
    test.readMonth.mockResolvedValue({
      ...response, selectedDate: date,
      days: [{ date, state: 'unknown', reason: 'visit-only' }, ...response.days.slice(1)],
    });
    return { ...test, readVisitDutyNavigation: vi.fn(async () => ({ workspace, ownDate: date as string | null })) };
  }

  it('probes only a selected visit day and returns no workspace or declaration', async () => {
    const test = visitPorts();
    const page = await readSelfVerifiedActualsPage(query, now, test);
    expect(page?.visitDutyDate).toBe(date);
    expect(JSON.stringify(page)).not.toContain(workspace.sessionId);
    expect(test.readVisitDutyNavigation).toHaveBeenCalledTimes(1);
    test.readMonth.mockResolvedValue(response);
    await readSelfVerifiedActualsPage({}, now, test);
    test.readMonth.mockResolvedValue({ ...response, selectedDate: date });
    await readSelfVerifiedActualsPage(query, now, test);
    expect(test.readVisitDutyNavigation).toHaveBeenCalledTimes(1);
  });

  it('keeps the month without a link on other-day, reviewer-only or failed navigation', async () => {
    const test = visitPorts();
    test.readVisitDutyNavigation.mockResolvedValueOnce({ workspace, ownDate: '2026-06-02' })
      .mockResolvedValueOnce({ workspace, ownDate: null }).mockRejectedValueOnce(new Error('unavailable'));
    for (let i = 0; i < 3; i++) {
      const page = await readSelfVerifiedActualsPage(query, now, test);
      expect(page?.result.selectedDate).toBe(date);
      expect(page?.visitDutyDate).toBeUndefined();
    }
  });

  it('rejects scope changes, revocation and late OFF during the independent probe', async () => {
    for (const field of ['actorId', 'sessionId', 'organizationId']) {
      const test = visitPorts();
      test.readVisitDutyNavigation.mockResolvedValueOnce({ workspace: { ...workspace, [field]: 'changed' }, ownDate: date });
      expect(await readSelfVerifiedActualsPage(query, now, test)).toBeNull();
    }
    for (const change of ['off', 'grant']) {
      const test = visitPorts();
      test.readVisitDutyNavigation.mockImplementationOnce(async () => {
        if (change === 'off') test.permitted.mockReturnValue(false);
        else test.readAdmission.mockResolvedValue({ ...admission, grantVersion: 112 });
        return { workspace, ownDate: date };
      });
      expect(await readSelfVerifiedActualsPage(query, now, test)).toBeNull();
    }
  });
});

describe('selected correction navigation on an independently authorized day', () => {
  const date = '2026-06-01';
  const selected = { date, state: 'remanded' };
  it.each(['off', 'revoked', 'unavailable'])('rechecks month admission after a correction lookup (%s)', async change => {
    const test = ports();
    test.readMonth.mockResolvedValue({ ...response, selectedDate: date, days: [selected, ...response.days.slice(1)] });
    const readCorrectionNavigation = vi.fn(async () => {
      if (change === 'off') test.permitted.mockReturnValue(false);
      if (change === 'revoked') test.readAdmission.mockResolvedValue({ ...admission, grantVersion: 112 });
      if (change === 'unavailable') throw Error('unavailable');
      return 'available' as const;
    });
    const page = await readSelfVerifiedActualsPage({ date, month: admission.month }, now, { ...test, readCorrectionNavigation });
    expect(readCorrectionNavigation).toHaveBeenCalledExactlyOnceWith(workspace, admission.modeVersion, selected);
    if (change === 'unavailable') {
      expect(page?.result.selectedDate).toBe(date);
      expect(page?.correctionDate).toBeUndefined();
    } else expect(page).toBeNull();
  });
});
