import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ from: vi.fn(), getUser: vi.fn(), getSession: vi.fn() }));
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: mocks.getUser, getSession: mocks.getSession } }),
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: mocks.from }) }));

import { updateSession } from './middleware';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('updateSession', () => {
  it('serves public pages with CSP without requiring a Supabase Auth request', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
    const response = await updateSession(
      new NextRequest('https://example.com/'),
      'test-nonce',
      "default-src 'self'",
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Security-Policy')).toBe("default-src 'self'");
  });

  it('keeps Supabase configuration mandatory on protected pages', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
    await expect(updateSession(
      new NextRequest('https://example.com/app'),
      'test-nonce',
      "default-src 'self'",
    )).rejects.toThrow('Supabase middleware environment is not configured');
  });
});

describe('protected page auth diagnostics', () => {
  beforeEach(() => {
    mocks.from.mockReset();
    mocks.getSession.mockReset();
    mocks.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'synthetic-user' } } });
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'synthetic-anon-key');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service-key');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  function mockSession(payload: object) {
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    mocks.getSession.mockResolvedValue({ data: { session: { access_token: `synthetic.${encoded}.placeholder` } } });
  }

  async function openProtectedPage() {
    return updateSession(new NextRequest('https://example.com/app/records'), 'test-nonce', "default-src 'self'");
  }

  it('keeps the fixed missing-session diagnostic without identifiers or a route', async () => {
    mockSession({});

    const response = await openProtectedPage();

    expect(new URL(response.headers.get('location')!).searchParams.get('error')).toBe('session_init_failed');
    expect(console.error).toHaveBeenCalledExactlyOnceWith('[middleware] JWT has no session_id');
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('keeps the fixed storage-failure diagnostic without provider details', async () => {
    mockSession({ session_id: '85000000-0000-4000-8000-000000000001' });
    const query = { select: vi.fn(), eq: vi.fn(), is: vi.fn(), gte: vi.fn(), gt: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: { message: 'synthetic store detail' } }) };
    for (const method of [query.select, query.eq, query.is, query.gte, query.gt]) method.mockReturnValue(query);
    mocks.from.mockReturnValueOnce(query);

    const response = await openProtectedPage();

    expect(new URL(response.headers.get('location')!).searchParams.get('error')).toBe('session_validation_unavailable');
    expect(console.error).toHaveBeenCalledExactlyOnceWith('[middleware] session activity lookup failed');
  });
});
