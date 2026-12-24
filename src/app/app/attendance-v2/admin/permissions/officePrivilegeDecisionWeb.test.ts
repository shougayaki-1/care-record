import { describe, expect, it, vi } from 'vitest';
import { confirmOfficePrivilegeDecisionForm, readOfficePrivilegeDecisionPage } from './officePrivilegeDecisionWeb';

vi.mock('server-only', () => ({}));

const decisionId = '10000000-0000-4000-8000-000000000001';
const reviewId = '10000000-0000-4000-8000-000000000002';
const scope = {
  actorId: '10000000-0000-4000-8000-000000000003',
  organizationId: '10000000-0000-4000-8000-000000000004',
};
const review = {
  decisionId, reviewId, action: 'issue', permission: 'read-office-settings',
  employerLabel: '合成雇用主', officeLabel: '合成北事業所', recipientLabel: '合成担当者',
  scopeFrom: '2027-01-01', scopeUntil: '2027-02-01', validFrom: '2027-03-01', validUntil: '2027-04-01',
  reviewExpiresAt: '2026-12-31T15:29:15.000Z', canReauthenticateWithPassword: true,
};

const source = () => ({
  permitted: vi.fn(() => true),
  getWorkspace: vi.fn<() => Promise<unknown>>(async () => scope),
  readDecision: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ status: 'ready', review })),
  confirmDecision: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ status: 'applied' })),
});
function form() {
  const data = new FormData();
  data.set('confirm', 'apply-office-privilege');
  data.set('password', 'example');
  return data;
}
const pin = { ...scope, decisionId, reviewId };

describe('office privilege operator Web scope (#510)', () => {
  it('returns a neutral denial on OFF or malformed ID before reads', async () => {
    const ports = source();
    ports.permitted.mockReturnValueOnce(false);
    expect(await readOfficePrivilegeDecisionPage(decisionId, ports)).toEqual({ state: 'denied' });
    expect(await readOfficePrivilegeDecisionPage('wrong', ports)).toEqual({ state: 'denied' });
    expect(ports.readDecision).not.toHaveBeenCalled();
    expect(ports.getWorkspace).not.toHaveBeenCalled();
  });

  it('only projects labels, periods and the exact modeled privilege for the same actor and workspace', async () => {
    const ports = source();
    const page = await readOfficePrivilegeDecisionPage(decisionId, ports);
    expect(page).toMatchObject({ state: 'ready', pin, canReauthenticateWithPassword: true });
    expect(ports.readDecision).toHaveBeenCalledExactlyOnceWith({ organizationId: scope.organizationId, decisionId });
    if (page.state !== 'ready') throw new Error('synthetic ready state expected');
    expect(JSON.stringify(page.view)).not.toContain(decisionId);
    expect(JSON.stringify(page.view)).not.toContain(reviewId);
    expect(page.view.permission).toBe('read-office-settings');
  });

  it('holds only on an explicit authorized held response, and suppresses it if the office changes', async () => {
    const ports = source();
    ports.readDecision.mockResolvedValue({ status: 'held' });
    expect(await readOfficePrivilegeDecisionPage(decisionId, ports)).toEqual({ state: 'held' });
    ports.getWorkspace.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, organizationId: reviewId });
    expect(await readOfficePrivilegeDecisionPage(decisionId, ports)).toEqual({ state: 'denied' });
  });

  it.each([
    { decisionId: reviewId }, { permission: 'read-worker-payroll' }, { personId: reviewId },
    { reviewExpiresAt: 'not-a-date' }, { scopeUntil: review.scopeFrom }, { action: 'initial' },
  ])('never projects a nonmatching or malformed review', async altered => {
    const ports = source();
    ports.readDecision.mockResolvedValueOnce({ status: 'ready', review: { ...review, ...altered } });
    expect(await readOfficePrivilegeDecisionPage(decisionId, ports)).toEqual({ state: 'denied' });
  });

  it('requires explicit submit and an exact current review with an admitted password method', async () => {
    const ports = source();
    expect(await confirmOfficePrivilegeDecisionForm(pin, new FormData(), ports)).toBe('denied');
    ports.readDecision.mockResolvedValueOnce({ status: 'ready', review: { ...review, canReauthenticateWithPassword: false } });
    expect(await confirmOfficePrivilegeDecisionForm(pin, form(), ports)).toBe('denied');
    ports.readDecision.mockResolvedValueOnce({ status: 'ready', review: { ...review, reviewId: decisionId } });
    expect(await confirmOfficePrivilegeDecisionForm(pin, form(), ports)).toBe('denied');
    expect(ports.confirmDecision).not.toHaveBeenCalled();
  });

  it.each([
    { ...scope, organizationId: reviewId }, { ...scope, actorId: reviewId },
  ])('does not look up the fixed decision or disclose a hold after a workspace or actor change', async latest => {
    const ports = source();
    ports.getWorkspace.mockResolvedValueOnce(latest);
    ports.readDecision.mockResolvedValueOnce({ status: 'held' });
    expect(await confirmOfficePrivilegeDecisionForm(pin, form(), ports)).toBe('denied');
    expect(ports.readDecision).not.toHaveBeenCalled();
    expect(ports.confirmDecision).not.toHaveBeenCalled();
  });

  it('forwards one exact confirmation without browser scope or credentials reaching the view', async () => {
    const ports = source();
    const data = form();
    data.set('reviewId', scope.actorId);
    data.set('actorId', decisionId);
    data.set('permission', 'read-worker-payroll');
    expect(await confirmOfficePrivilegeDecisionForm(pin, data, ports)).toBe('applied');
    expect(ports.confirmDecision).toHaveBeenCalledExactlyOnceWith({
      organizationId: scope.organizationId, decisionId, reviewId, password: 'example',
    });
  });

  it.each(['transport', 'switch-after-write', 'unexpected-extra-data'])('never retries a possible write (%s)', async cause => {
    const ports = source();
    if (cause === 'transport') ports.confirmDecision.mockRejectedValueOnce(new Error('synthetic transport failure'));
    if (cause === 'switch-after-write') ports.confirmDecision.mockImplementationOnce(async () => {
      ports.permitted.mockReturnValue(false);
      return { status: 'applied' };
    });
    if (cause === 'unexpected-extra-data') ports.confirmDecision.mockResolvedValueOnce({ status: 'applied', token: 'synthetic' });
    expect(await confirmOfficePrivilegeDecisionForm(pin, form(), ports)).toBe('unknown');
    expect(ports.confirmDecision).toHaveBeenCalledTimes(1);
  });
});
