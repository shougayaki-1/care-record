import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formalModeWeb } from './[decisionId]/formalModeWeb';
import { readFormalModeInbox, readStoppedHistory } from './operationsServer';

const fake = vi.hoisted(() => ({ workspace: vi.fn(), rpc: vi.fn() }));
vi.mock('../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: fake.workspace }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: fake.rpc }) }));

const key = (n: number) => '31100000-0000-4000-8000-' + String(n).padStart(12, '0');
const workspace = { actorId: key(1), organizationId: key(2), sessionId: key(3) };
const caseRef = { decisionId: key(4), reviewId: key(5) };
const expiresAt = '2033-01-01T00:00:00+00:00';
const paper = {
  ...caseRef, organizationLabel: '合成の事業所', action: 'resume', previousMode: 'emergency-stop',
  expectedModeVersion: 18, effectiveFrom: '2026-10-15', expiresAt, canReauthenticateWithPassword: true,
};
const form = new FormData();
form.set('password', 'synthetic');
function setup(review = paper) {
  const read = vi.fn().mockResolvedValue({ status: 'ready', review });
  const proof = vi.fn().mockResolvedValue({ token: 'a'.repeat(43) });
  const submit = vi.fn().mockResolvedValue({ status: 'applied', mode: 'formal', modeVersion: 19, reviewId: key(5) });
  const web = formalModeWeb({ permitted: () => true, workspace: fake.workspace, read, proof, submit });
  return { web, read, proof, submit };
}
beforeEach(() => {
  vi.resetAllMocks();
  fake.workspace.mockResolvedValue(workspace);
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T11:00:00+09:00'));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('運用決裁の独立承認と反映', () => {
  it.each([
    ['off', 'activate', 'formal'], ['formal', 'stop', 'normal-stop'],
    ['normal-stop', 'emergency', 'emergency-stop'], ['formal', 'emergency', 'emergency-stop'],
    ['normal-stop', 'resume', 'formal'], ['emergency-stop', 'resume', 'formal'],
  ])('%s から %s の結果だけを受理する', async (previousMode, action, mode) => {
    const f = setup({ ...paper, previousMode, action });
    f.submit.mockResolvedValue({ status: 'applied', mode, modeVersion: 19, reviewId: key(5) });
    const { pin } = await f.web.load(key(4), 'apply');
    expect(pin).toBeDefined();
    expect(await f.web.submit(pin!, form)).toEqual({ status: 'applied', mode });
    expect(f.proof).toHaveBeenCalledWith('synthetic', { ...caseRef, organizationId: key(2), modeVersion: 18 });
    expect(f.submit).toHaveBeenCalledOnce();
  });
  it('本人確認後の開始日変更、モード不一致、世代再送を拒否する', async () => {
    const f = setup();
    const { pin } = await f.web.load(key(4), 'apply');
    f.proof.mockImplementationOnce(async () => {
      f.read.mockResolvedValueOnce({ status: 'ready', review: { ...paper, effectiveFrom: '2026-10-16' } });
      return { token: 'a'.repeat(43) };
    });
    expect(await f.web.submit(pin!, form)).toEqual({ status: 'held' });
    expect(f.submit).not.toHaveBeenCalled();
    for (const mode of ['formal', 'normal-stop']) {
      f.submit.mockResolvedValueOnce({ status: 'applied', mode, modeVersion: mode === 'formal' ? 18 : 19, reviewId: key(5) });
      expect(await f.web.submit(pin!, form)).toEqual({ status: 'unknown' });
    }
  });
  it('OFFからの再開、開始日なしの新規開始、異なる担当の決裁を拒否する', async () => {
    const f = setup({ ...paper, previousMode: 'off' });
    expect((await f.web.load(key(4), 'review')).view.status).toBe('denied');
    f.read.mockResolvedValueOnce({ status: 'ready', review: { ...paper, previousMode: 'off', action: 'activate', effectiveFrom: null } });
    expect((await f.web.load(key(4), 'review')).view.status).toBe('denied');
    expect((await f.web.load(key(8), 'apply')).view.status).toBe('denied');
  });
  it('独立承認が反映権限を兼ねない', async () => {
    const f = setup();
    f.submit.mockResolvedValueOnce({ status: 'confirmed', reviewId: key(5) });
    const { pin } = await f.web.load(key(4), 'review');
    expect(await f.web.submit(pin!, form)).toEqual({ status: 'confirmed' });
    expect(f.submit.mock.calls[0][1]).toBe('review');
  });
});

describe('事業所設定と履歴の公開範囲', () => {
  it('管理操作と本人履歴は別々に制御し、設定では業務データを受け取らない', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_FORMAL_MODE_CONTROL_ENABLED', 'false');
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    expect(await readFormalModeInbox()).toBeNull();
    expect(await readStoppedHistory()).toBeNull();
    expect(fake.rpc).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_FORMAL_MODE_CONTROL_ENABLED', 'true');
    const data = { mode: 'emergency-stop', modeVersion: 18, effectiveFrom: '2026-10-15',
      items: [{ decisionId: key(4), lane: 'review', action: 'resume', expiresAt }] };
    fake.rpc.mockResolvedValueOnce({ data });
    expect(await readFormalModeInbox()).toEqual({ data, organizationId: key(2) });
    expect(await readStoppedHistory()).toBeNull();
    fake.rpc.mockResolvedValueOnce({ data: { ...data, staff: key(7) } });
    expect(await readFormalModeInbox()).toBeNull();
  });
  it('有効な本人用月締め履歴に限定し、組織変更時は破棄する', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    const data = [{ month: '2026-11-01', reopened: true }];
    fake.rpc.mockResolvedValue({ data });
    expect(await readStoppedHistory()).toEqual({ data, organizationId: key(2) });
    fake.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, organizationId: key(9) });
    expect(await readStoppedHistory()).toBeNull();
    fake.rpc.mockResolvedValueOnce({ data: [{ ...data[0], seconds: 3600 }] });
    expect(await readStoppedHistory()).toBeNull();
  });
});
