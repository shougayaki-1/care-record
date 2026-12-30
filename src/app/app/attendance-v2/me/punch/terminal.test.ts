import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('@/utils/supabase/auth', () => ({}));
vi.mock('@/utils/supabase/reauth', () => ({}));
vi.mock('./punchWeb', () => ({}));

import { terminalCandidate } from './terminal';

describe('共用端末で本人が確認した操作', () => {
  const event = randomUUID();
  const fixed = { organization: randomUUID(), decision: randomUUID(), event, kind: 'clock_in' } as const;
  const base = { state: 'prepared', eventId: event, stepId: randomUUID(), reviewId: randomUUID(),
    terminal: randomUUID(), generation: randomUUID(), sequence: 3, revision: 4, kind: 'clock_in', occurredAtMs: 1_820_147_100_000 };
  it('引き渡すのは操作・種類と時刻だけ', () => {
    expect(terminalCandidate(base, fixed)).toEqual({ eventId: event, kind: 'clock_in', occurredAtMs: base.occurredAtMs });
  });
  it.each([{ state: 'held' }, { eventId: randomUUID() }, { kind: 'clock_out' }, { sequence: 0 },
    { revision: 0 }, { generation: null }, { latitude: 0 }, { occurredAtMs: -1 }])('不一致 %# では候補を作らない', patch => {
    expect(terminalCandidate({ ...base, ...patch }, fixed)).toBeNull();
  });
});
