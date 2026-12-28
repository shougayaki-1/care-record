import { describe, expect, it } from 'vitest';
import { readProtectedReviewPacket, protectedScheduledReviewEnabled } from './protectedScheduledReview';

describe('protected weekly review command input boundary', () => {
  it('requires a separately enabled environment including the production guard', () => {
    expect(protectedScheduledReviewEnabled({})).toBe(false);
    expect(protectedScheduledReviewEnabled({APP_ENV:'staging',AUDIT_SCHEDULED_REVIEW_ENABLED:'true'})).toBe(true);
    expect(protectedScheduledReviewEnabled({APP_ENV:'production',AUDIT_SCHEDULED_REVIEW_ENABLED:'true'})).toBe(false);
    expect(protectedScheduledReviewEnabled({APP_ENV:'production',AUDIT_SCHEDULED_REVIEW_ENABLED:'true',AUDIT_SCHEDULED_REVIEW_PRODUCTION_APPROVED:'true'})).toBe(true);
    expect(protectedScheduledReviewEnabled({APP_ENV:'local',AUDIT_SCHEDULED_REVIEW_ENABLED:'true'})).toBe(false);
  });
  it('enforces exact input size across chunks and rejects an aborted input', async () => {
    async function* chunks(...parts: Buffer[]) {yield* parts;}
    const max=120*1024;
    await expect(readProtectedReviewPacket(chunks(Buffer.alloc(max-1),Buffer.alloc(1))))
      .resolves.toHaveLength(max);
    await expect(readProtectedReviewPacket(chunks(Buffer.alloc(max),Buffer.alloc(1))))
      .rejects.toMatchObject({category:'mismatch'});
    const abort=new AbortController();abort.abort();
    await expect(readProtectedReviewPacket(chunks(),abort.signal)).rejects.toMatchObject({category:'incomplete'});
  });
});
