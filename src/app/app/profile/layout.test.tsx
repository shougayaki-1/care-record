import { beforeEach, expect, it, vi } from 'vitest';
import Layout from './layout';

const ports = vi.hoisted(() => ({
  workspace: vi.fn(), home: vi.fn(), inbox: vi.fn(), enabled: vi.fn(),
}));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: ports.enabled }));
vi.mock('../attendance-v2/admin/formal-mode/operationsServer', () => ({ readFormalModeInbox: ports.inbox }));
vi.mock('../attendance-v2/me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: ports.workspace }));
vi.mock('../attendance-v2/readHome', () => ({ readAttendanceHome: ports.home }));

const scope = { actorId: 'actor', organizationId: 'org', sessionId: 'session' };
async function menu() {
  return (await Layout({ children: null })).props.value;
}

beforeEach(() => {
  vi.resetAllMocks();
  ports.enabled.mockReturnValue(true);
  ports.workspace.mockResolvedValue(scope);
  ports.home.mockResolvedValue({ entry: { kind: 'available' } });
  ports.inbox.mockResolvedValue(null);
});

it('keeps the authorized control plane independent while operational reads are disabled', async () => {
  ports.enabled.mockReturnValue(false);
  ports.inbox.mockResolvedValue({ organizationId: 'org', data: { items: ['private'] } });
  expect(await menu()).toEqual({ operations: 'org', attendance: undefined });
  expect(ports.workspace).not.toHaveBeenCalled();
  expect(ports.home).not.toHaveBeenCalled();
});

it('sends only the selected scope to the client after read-back', async () => {
  expect(await menu()).toEqual({ operations: undefined, attendance: 'org' });
  expect(ports.workspace).toHaveBeenCalledTimes(2);
});

it.each(['actorId', 'organizationId', 'sessionId'])('drops the shortcut after a change to %s', async key => {
  ports.workspace.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, [key]: 'changed' });
  expect((await menu()).attendance).toBeUndefined();
});

it('does not expose a link when the home is empty, unavailable or stopped during discovery', async () => {
  ports.home.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('unavailable'));
  expect((await menu()).attendance).toBeUndefined();
  expect((await menu()).attendance).toBeUndefined();
  ports.enabled.mockReturnValueOnce(true).mockReturnValueOnce(false);
  expect((await menu()).attendance).toBeUndefined();
});
