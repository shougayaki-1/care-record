import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ordinaryApprovalInboxWeb } from './ordinaryApprovalInboxWeb';

const id = (n: number) => '23300000-5000-4000-8000-' + n.toString().padStart(12, '0');
const scope = { actorId: id(1), organizationId: id(2), sessionId: id(3) };
const offer = {
  caseId: id(4), stage: 'start', operation: 'attendance-view-own', action: 'issue',
  expiresAt: '2026-12-20T03:20:00+00:00', officeLabel: '合成事業所',
  scopeFrom: '2026-12-20', scopeUntil: '2027-01-01',
};
const review = { ...offer, stage: 'review', caseId: id(5), operation: 'attendance-approve' };
const asTasks = (...tasks: unknown[]) => ({ status: 'ready', tasks });
const validForm = () => {
  const form = new FormData();
  form.set('intent', 'start-ordinary-offer');
  return form;
};

describe('protected ordinary approval role inbox', () => {
  const ports = { enabled: vi.fn(), workspace: vi.fn(), list: vi.fn(), start: vi.fn() };
  const inbox = ordinaryApprovalInboxWeb(ports);
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-20T03:01:00Z'));
    ports.enabled.mockReturnValue(true);
    ports.workspace.mockResolvedValue(scope);
    ports.list.mockResolvedValue(asTasks(offer, review));
    ports.start.mockResolvedValue({ status: 'started' });
  });
  afterEach(() => vi.restoreAllMocks());

  it('OFF, no accepted actor/session or a changed workspace gives no tasks', async () => {
    ports.enabled.mockReturnValueOnce(false);
    expect(await inbox.read()).toBeNull();
    expect(ports.workspace).not.toHaveBeenCalled();
    ports.workspace.mockResolvedValueOnce({ ...scope, sessionId: '' });
    expect(await inbox.read()).toBeNull();
    expect(ports.list).not.toHaveBeenCalled();
    ports.workspace.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, organizationId: id(8) });
    expect(await inbox.read()).toBeNull();
  });

  it('only accepts the bounded, protected task shape; no custody reference or worker data', async () => {
    expect((await inbox.read())?.tasks.map(t => t.stage)).toEqual(['start', 'review']);
    for (const invalid of [
      { status: 'denied' }, asTasks({ ...offer, workerLabel: '非公開' }), asTasks({ ...offer, evidenceId: id(8) }),
      asTasks({ ...offer, officeLabel: '表示\u202e' }), asTasks(offer, offer),
      asTasks({ ...offer, expiresAt: '2026-12-20T03:01:00+00:00' }),
      asTasks({ ...offer, operation: 'attendance-submit-own-initial' }),
    ]) {
      ports.list.mockResolvedValueOnce(invalid);
      expect(await inbox.read()).toBeNull();
    }
  });

  it.each(['payroll-export-formal', 'payroll-retrieve-output'])(
    'allows only withdrawal of the exact already issued payroll capability %s',
    async (operation) => {
      ports.list.mockResolvedValueOnce(asTasks({ ...offer, operation, action: 'issue' }));
      expect(await inbox.read()).toBeNull();
      ports.list.mockResolvedValue(asTasks({ ...offer, operation, action: 'revoke-grant' }));
      const initial = (await inbox.read())!;
      expect(await inbox.start(inbox.bind(initial.workspace, initial.tasks[0]), 'initial', validForm())).toBe('started');
      expect(ports.start).toHaveBeenCalledExactlyOnceWith(scope.organizationId, offer.caseId);
    },
  );

  it.each(['payroll-allocation-submit-own','payroll-allocation-view-own','payroll-allocation-confirm','payroll-allocation-read'])(
    'uses the exact protected allocation purpose for issue and revoke without repurposing existing payroll authority: %s',
    async (operation) => {
      for (const action of ['issue','revoke-grant']) {
        ports.list.mockResolvedValue(asTasks({ ...offer, operation, action }));
        const initial = (await inbox.read())!;
        expect(initial.tasks[0]).toMatchObject({ operation, action });
        expect(await inbox.start(inbox.bind(initial.workspace, initial.tasks[0]), 'initial', validForm())).toBe('started');
      }
      expect(ports.start).toHaveBeenCalledTimes(2);
      ports.list.mockResolvedValueOnce(asTasks({ ...offer, operation, workerLabel: '非公開' }));
      expect(await inbox.read()).toBeNull();
    },
  );

  it('rejects an unrecognized allocation purpose and does not swap a pinned grant purpose', async () => {
    ports.list.mockResolvedValueOnce(asTasks({ ...offer, operation: 'payroll-allocation-export' }));
    expect(await inbox.read()).toBeNull();
    ports.list.mockResolvedValueOnce(asTasks({ ...offer, operation: 'payroll-allocation-submit-own' }));
    const initial = (await inbox.read())!;
    const pin = inbox.bind(initial.workspace, initial.tasks[0]);
    ports.list.mockResolvedValueOnce(asTasks({ ...offer, operation: 'payroll-allocation-view-own' }));
    expect(await inbox.start(pin, 'initial', validForm())).toBe('denied');
    expect(ports.start).not.toHaveBeenCalled();
  });

  it('starts only the server-pinned offer and ignores submitted actor/scope/identity data', async () => {
    const initial = (await inbox.read())!;
    const bound = inbox.bind(initial.workspace, initial.tasks[0]);
    const form = validForm();
    form.set('caseId', id(8));
    form.set('organizationId', id(9));
    form.set('operation', 'attendance-finalize');
    expect(await inbox.start(bound, 'initial', form)).toBe('started');
    expect(ports.start).toHaveBeenCalledExactlyOnceWith(scope.organizationId, offer.caseId);
  });

  it('does not start a review item or an offer changed, expired or withdrawn after render', async () => {
    const initial = (await inbox.read())!;
    const startPin = inbox.bind(initial.workspace, initial.tasks[0]);
    const reviewPin = inbox.bind(initial.workspace, initial.tasks[1]);
    expect(await inbox.start(reviewPin, 'initial', validForm())).toBe('denied');
    ports.list.mockResolvedValueOnce(asTasks({ ...offer, action: 'revoke-grant' }));
    expect(await inbox.start(startPin, 'initial', validForm())).toBe('denied');
    ports.list.mockResolvedValueOnce(asTasks(review));
    expect(await inbox.start(startPin, 'initial', validForm())).toBe('denied');
    expect(ports.start).not.toHaveBeenCalled();
  });

  it('session change, repeated submit and ambiguity never dispatch a second start', async () => {
    const initial = (await inbox.read())!;
    const bound = inbox.bind(initial.workspace, initial.tasks[0]);
    ports.workspace.mockResolvedValueOnce({ ...scope, sessionId: id(9) });
    expect(await inbox.start(bound, 'initial', validForm())).toBe('denied');
    const duplicate = validForm();
    duplicate.append('intent', 'start-ordinary-offer');
    expect(await inbox.start(bound, 'initial', duplicate)).toBe('denied');
    ports.start.mockRejectedValueOnce(new Error('connection lost'));
    expect(await inbox.start(bound, 'initial', validForm())).toBe('unknown');
    expect(await inbox.start(bound, 'unknown', validForm())).toBe('unknown');
    expect(ports.start).toHaveBeenCalledOnce();
  });
});
