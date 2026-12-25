import { describe, expect, it, vi } from 'vitest';
import { confirmOfficeIntakeReviewForm, prepareOfficeIntakeForm, readOfficeInboxPage } from './setupOfficeInboxWeb';

vi.mock('server-only', () => ({}));

const intakeId = '60000000-0000-4000-8000-000000000001';
const caseId = '60000000-0000-4000-8000-000000000002';
const reviewId = '60000000-0000-4000-8000-000000000003';
const scope = {
  actorId: '60000000-0000-4000-8000-000000000004',
  organizationId: '60000000-0000-4000-8000-000000000005',
  sessionId: '60000000-0000-4000-8000-000000000006',
};
const welcome = {
  status: 'ready', stage: 'prepare', action: 'initial', intakeId, employerLabel: '合成雇用主',
  officeLabel: '合成事業所', recipientLabel: '合成対象', validUntil: '2027-04-01', expiresAt: '2026-12-31T15:00:00Z',
};
const review = { ...welcome, stage: 'review', validFrom: '2027-01-01', canReauthenticateWithPassword: true, caseId, reviewId };
const preparePin = { ...scope, intakeId };
const reviewPin = { ...preparePin, caseId, reviewId };
const ports = () => ({
  permitted: vi.fn(() => true),
  browserScope: vi.fn<() => Promise<unknown>>(async () => scope),
  readInbox: vi.fn<(_: unknown) => Promise<unknown>>(async () => welcome),
  prepareIntake: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ status: 'prepared', caseId })),
  reviewIntake: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ status: 'confirmed' })),
});
function form(intent: string) {
  const data = new FormData();
  data.set('confirm', intent);
  data.set('password', 'example');
  return data;
}

describe('protected single office setup intake', () => {
  it('does not query intake outside permitted setup or a valid active session', async () => {
    const f = ports();
    f.permitted.mockReturnValueOnce(false);
    expect(await readOfficeInboxPage(f)).toEqual({ state: 'denied' });
    f.browserScope.mockResolvedValueOnce({ ...scope, sessionId: null });
    expect(await readOfficeInboxPage(f)).toEqual({ state: 'denied' });
    expect(f.readInbox).not.toHaveBeenCalled();
  });

  it('projects the protected prepare case without disclosing opaque private IDs or guessing its start date', async () => {
    const f = ports();
    const page = await readOfficeInboxPage(f);
    expect(page).toMatchObject({ state: 'prepare', pin: preparePin });
    if (page.state !== 'prepare') throw new Error('synthetic prepare expected');
    expect(Object.keys(page.view).sort()).toEqual(['deadlineAt','employerLabel','officeLabel','subjectLabel','validUntil']);
    expect(JSON.stringify(page.view)).not.toContain(intakeId);
  });

  it('prepares exactly the fixed intake without forwarding password, scope or manually entered source', async () => {
    const f = ports();
    const data = form('prepare-office-intake');
    data.set('intakeId', caseId);
    expect(await prepareOfficeIntakeForm(preparePin, data, f)).toBe('prepared');
    expect(f.prepareIntake).toHaveBeenCalledExactlyOnceWith({ organizationId: scope.organizationId, intakeId });
    expect(f.reviewIntake).not.toHaveBeenCalled();
  });

  it.each([{ intakeId: reviewId }, { action: 'recover' }, { stage: 'register' }])(
    'does not dispatch review for a changed or incompatible intake', async altered => {
      const f = ports();
      f.readInbox.mockResolvedValueOnce({ ...review, ...altered });
      expect(await confirmOfficeIntakeReviewForm(reviewPin, form('confirm-setup-review'), f)).toBe('denied');
      expect(f.reviewIntake).not.toHaveBeenCalled();
    },
  );

  it('looks up new evidence only after the same operator session is current', async () => {
    const f = ports();
    f.browserScope.mockResolvedValueOnce({ ...scope, sessionId: reviewId });
    expect(await confirmOfficeIntakeReviewForm(reviewPin, form('confirm-setup-review'), f)).toBe('denied');
    expect(f.readInbox).not.toHaveBeenCalled();
  });

  it('only confirms the current independent intake; no replacement evidence or subject ID is accepted from the screen', async () => {
    const f = ports();
    f.readInbox.mockResolvedValue(review);
    const data = form('confirm-setup-review');
    data.set('independentBasisId', caseId);
    expect(await confirmOfficeIntakeReviewForm(reviewPin, data, f)).toBe('confirmed');
    expect(f.reviewIntake).toHaveBeenCalledExactlyOnceWith({ organizationId: scope.organizationId, intakeId, reviewId, password: 'example' });
  });

  it('an unknown write ends without a replay or follow-up write', async () => {
    const f = ports();
    f.readInbox.mockResolvedValue(review);
    f.reviewIntake.mockRejectedValueOnce(new Error('synthetic disconnect'));
    expect(await confirmOfficeIntakeReviewForm(reviewPin, form('confirm-setup-review'), f)).toBe('unknown');
    expect(f.reviewIntake).toHaveBeenCalledTimes(1);
  });
});
