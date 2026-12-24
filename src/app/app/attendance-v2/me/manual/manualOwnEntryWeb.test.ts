import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readManualOwnEntry, submitManualOwnEntry, type ManualEntryPorts } from './manualOwnEntryWeb';

const id = (n: number) => `02140000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const workDate = '2028-02-29';
const own = { actorId: id(1), organizationId: id(2), sessionId: id(3) };
const receipt = {
  status: 'ready', workDate, modeVersion: 4, grantVersion: 5, bindingVersion: 6, selectionRevision: 7, selectionHeadVersion: 8,
};
const submitted = { status: 'submitted', workDate };
const command = {
  requestId: id(10), confirmComplete: true, rows: [
    { kind: 'work', from: '09:00:01', until: '12:00' },
    { kind: 'break', from: '12:00', until: '12:45' },
    { kind: 'work', from: '12:45', until: '17:00:02' },
  ],
};
const ports = {
  permitted: vi.fn<ManualEntryPorts['permitted']>(),
  readWorkspace: vi.fn<ManualEntryPorts['readWorkspace']>(),
  readDay: vi.fn<ManualEntryPorts['readDay']>(),
  submitDay: vi.fn<ManualEntryPorts['submitDay']>(),
};

async function pin() {
  const state = await readManualOwnEntry(workDate, ports);
  if (state.state !== 'ready') throw new Error('expected an admitted fixture');
  return state.pin;
}

beforeEach(() => {
  vi.resetAllMocks();
  ports.permitted.mockReturnValue(true);
  ports.readWorkspace.mockResolvedValue(own);
  ports.readDay.mockResolvedValue(receipt);
  ports.submitDay.mockResolvedValue({ ...submitted, receiptId: id(99) });
});

describe('first manual day Web boundary', () => {
  it('refuses malformed dates and runtime OFF before workspace or backend calls', async () => {
    expect(await readManualOwnEntry('2028-02-30', ports)).toEqual({ state: 'denied' });
    ports.permitted.mockReturnValue(false);
    expect(await readManualOwnEntry(workDate, ports)).toEqual({ state: 'denied' });
    expect(ports.readWorkspace).not.toHaveBeenCalled();
    expect(ports.readDay).not.toHaveBeenCalled();
  });

  it.each(['actorId', 'organizationId', 'sessionId'] as const)('does not disclose a read when %s changes', async key => {
    ports.readWorkspace.mockResolvedValueOnce(own).mockResolvedValueOnce({ ...own, [key]: id(31) });
    expect(await readManualOwnEntry(workDate, ports)).toEqual({ state: 'denied' });
    expect(ports.readDay).toHaveBeenCalledExactlyOnceWith({ organizationId: own.organizationId, workDate });
  });

  it('only confirms an exact selected-day receipt and withholds an extra payload', async () => {
    ports.readDay.mockResolvedValueOnce({ ...submitted, workDate: '2028-02-28' });
    expect(await readManualOwnEntry(workDate, ports)).toEqual({ state: 'denied' });
    ports.readDay.mockResolvedValueOnce({ ...receipt, ordinaryData: 'not in the safe contract' });
    expect(await readManualOwnEntry(workDate, ports)).toEqual({ state: 'denied' });
    ports.readDay.mockResolvedValueOnce(submitted);
    expect(await readManualOwnEntry(workDate, ports)).toEqual({ state: 'submitted' });
  });

  it.each(['modeVersion', 'grantVersion', 'bindingVersion', 'selectionRevision', 'selectionHeadVersion'] as const)(
    'does not write when the rendered %s changed', async field => {
      const admitted = await pin();
      ports.readDay.mockResolvedValue({ ...receipt, [field]: receipt[field] + 1 });
      expect(await submitManualOwnEntry(admitted, command, ports)).toBe('changed');
      expect(ports.submitDay).not.toHaveBeenCalled();
    },
  );

  it('does not read a new workspace or submit from a previously rendered screen', async () => {
    const admitted = await pin();
    ports.readDay.mockClear();
    ports.readWorkspace.mockResolvedValueOnce({ ...own, organizationId: id(41) });
    expect(await submitManualOwnEntry(admitted, command, ports)).toBe('denied');
    expect(ports.readDay).not.toHaveBeenCalled();
    expect(ports.submitDay).not.toHaveBeenCalled();
  });

  it('does not normalize invalid input, accept caller scope, or submit without every entry confirmed', async () => {
    const admitted = await pin();
    ports.readDay.mockClear();
    for (const input of [null, { ...command, organizationId: id(9) }, { ...command, confirmComplete: false },
      { ...command, rows: [] }, { ...command, rows: [{ kind: 'work', from: '', until: '00:00' }] }]) {
      expect(await submitManualOwnEntry(admitted, input, ports)).toBe('held');
    }
    expect(ports.readDay).not.toHaveBeenCalled();
    expect(ports.submitDay).not.toHaveBeenCalled();
  });

  it('makes a single exact submission with separately typed work and break and no approved state', async () => {
    const admitted = await pin();
    expect(await submitManualOwnEntry(admitted, command, ports)).toBe('submitted');
    const s = (clock: string) => Date.parse(`${workDate}T${clock}+09:00`) / 1_000;
    expect(ports.submitDay).toHaveBeenCalledExactlyOnceWith({
      organizationId: own.organizationId, workDate, requestId: command.requestId, confirmComplete: true,
      modeVersion: 4, grantVersion: 5, bindingVersion: 6, selectionRevision: 7, selectionHeadVersion: 8,
      intervals: [
        { kind: 'work', startSecond: s('09:00:01'), endSecond: s('12:00:00') },
        { kind: 'break', startSecond: s('12:00:00'), endSecond: s('12:45:00') },
        { kind: 'work', startSecond: s('12:45:00'), endSecond: s('17:00:02') },
      ],
    });
  });

  it('reports unknown without retry if the acknowledged write belongs to another day or the browser lease changed', async () => {
    const admitted = await pin();
    ports.submitDay.mockResolvedValueOnce({ ...submitted, workDate: '2028-02-28', receiptId: id(99) });
    expect(await submitManualOwnEntry(admitted, command, ports)).toBe('unknown');
    expect(ports.submitDay).toHaveBeenCalledTimes(1);
    ports.submitDay.mockImplementationOnce(async () => {
      ports.readWorkspace.mockResolvedValue({ ...own, sessionId: id(91) });
      return { ...submitted, receiptId: id(99) };
    });
    expect(await submitManualOwnEntry(admitted, command, ports)).toBe('unknown');
    expect(ports.submitDay).toHaveBeenCalledTimes(2);
  });

  it('does not reissue a submission after readback proves a previously confirmed day', async () => {
    const admitted = await pin();
    ports.submitDay.mockRejectedValueOnce(new Error('synthetic ambiguous transport'));
    expect(await submitManualOwnEntry(admitted, command, ports)).toBe('unknown');
    ports.readDay.mockResolvedValue(submitted);
    expect(await readManualOwnEntry(workDate, ports)).toEqual({ state: 'submitted' });
    expect(await submitManualOwnEntry(admitted, command, ports)).toBe('changed');
    expect(ports.submitDay).toHaveBeenCalledTimes(1);
  });
});
