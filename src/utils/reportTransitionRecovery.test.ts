import { describe, expect, it } from 'vitest';
import { readTransitionReceipt, transitionFailure, TRANSITION_UNKNOWN } from './reportTransitionRecovery';

describe('transition receipts', () => {
  it('uses the same distinct nonempty IDs as the server action', async () => {
    const data = { success: true, updated: 2 };
    await expect(readTransitionReceipt(Promise.resolve({ ok: true, data }), ['a', '', 'a', 'b'])).resolves.toEqual(data);
  });

  it.each([undefined, null, {}, { success: false, updated: 1 }, { success: true, updated: '1' },
    { success: true, updated: 0 }, { success: true, updated: 2 }])('requires a matching success receipt %#', async data => {
    const result = readTransitionReceipt(Promise.resolve({ ok: true, data }), ['a']);
    await expect(result.catch(error => transitionFailure(error, 'a'))).resolves.toMatchObject({
      code: TRANSITION_UNKNOWN, reportId: 'a',
    });
  });

  it.each([undefined, null, { ok: false }, { ok: false, error: { code: 'VALIDATION_ERROR' } },
    { ok: false, error: { code: 'NOT_FOUND', message: '  ' } },
    { ok: false, error: { code: 'VERSION_CONFLICT', message: 123 } },
    { ok: false, error: { code: 'unknown', message: 'private detail' } },
    { ok: 'true', data: { success: true, updated: 1 } },
  ])('does not treat incomplete or unknown replies as an explicit rejection %#', async reply => {
    await expect(readTransitionReceipt(Promise.resolve(reply), ['a'])).rejects.toMatchObject({
      code: TRANSITION_UNKNOWN, message: expect.not.stringContaining('private detail'),
    });
  });

  it.each(['UNAUTHENTICATED', 'SESSION_EXPIRED', 'FORBIDDEN'])('uses safe recovery text for %s', async code => {
    for (const error of [{ code }, { code, message: 'private detail' }]) {
      await expect(readTransitionReceipt(Promise.resolve({ ok: false, error }), ['a'])).rejects.toMatchObject({
        code, message: expect.stringMatching(code === 'FORBIDDEN' ? /権限/ : /ログイン/),
      });
    }
  });

  it.each(['VALIDATION_ERROR', 'VERSION_CONFLICT', 'NOT_FOUND'] as const)('keeps an explicit %s rejection', async code => {
    const result = readTransitionReceipt(Promise.resolve({ ok: false, error: { code, message: '確認が必要です' } }), ['a']);
    await expect(result.catch(error => transitionFailure(error))).resolves.toMatchObject({ code });
  });
});
