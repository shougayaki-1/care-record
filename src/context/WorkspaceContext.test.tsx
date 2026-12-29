// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { StrictMode, useEffect, useState } from 'react';

const mocks = vi.hoisted(() => ({
  callback: null as ((event: AuthChangeEvent, session: Session | null) => void) | null,
  getSession: vi.fn(),
  query: vi.fn(),
  select: vi.fn(),
  navigate: vi.fn(),
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/app' }));
vi.mock('@/lib/supabase', () => ({ supabase: {
  auth: {
    onAuthStateChange: (callback: typeof mocks.callback) => {
      mocks.callback = callback;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    },
    getSession: mocks.getSession,
  },
  from: (table: string) => ({ select: () => ({ eq: () => table === 'profiles'
    ? { maybeSingle: () => mocks.query(table) } : mocks.query(table) }) }),
} }));
vi.mock('@/app/actions/user', () => ({ setLastOrganization: mocks.select }));
vi.mock('./workspaceNavigation', () => ({ navigateWorkspace: mocks.navigate }));
vi.mock('@/components/auth/RecoveryLogoutButton', () => ({ RecoveryLogoutButton: () => <button>ログアウト</button> }));

import { WorkspaceProvider, useWorkspace } from './WorkspaceContext';
import { ConfirmProvider, useConfirm } from '@/components/ui/ConfirmProvider';
import { rememberStatisticsRecordReturn, prepareStatisticsReadbackReturn, takeStatisticsRecordReturn, completeStatisticsRecordReturn } from '@/utils/statisticsRecordReturn';
import { rememberReportListReturn, prepareReportListReadbackReturn, completeReportListReturn } from '@/utils/reportListRecordReturn';
function Status() { return <div>{useWorkspace().status}</div>; }
const session = syntheticSession('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 1);

beforeEach(() => { vi.useFakeTimers(); mocks.callback = null; mocks.getSession.mockReset(); mocks.query.mockReset(); mocks.select.mockReset(); mocks.navigate.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('workspace initialization', () => {
  it('routes a resolved empty membership separately from an error', async () => {
    mocks.query.mockImplementation((table: string) => Promise.resolve({ data: table === 'profiles' ? null : [], error: null }));
    render(<WorkspaceProvider><Status /></WorkspaceProvider>);
    await act(async () => { mocks.callback!('INITIAL_SESSION', session); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('no_membership')).toBeTruthy();
  });

  it('keeps the normal membership flow ready', async () => {
    mocks.query.mockImplementation((table: string) => Promise.resolve({ data: table === 'profiles' ? null : [
      { role: 'owner', organizations: { id: 'org', name: 'Synthetic org' }, organization_member_roles: [] },
    ], error: null }));
    render(<WorkspaceProvider><Status /></WorkspaceProvider>);
    await act(async () => { mocks.callback!('INITIAL_SESSION', session); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('ready')).toBeTruthy();
  });

  it('handles the initial event after a Strict Mode subscription restart', async () => {
    mocks.query.mockImplementation((table: string) => Promise.resolve({ data: table === 'profiles' ? null : [], error: null }));
    render(<StrictMode><WorkspaceProvider><Status /></WorkspaceProvider></StrictMode>);
    await act(async () => { mocks.callback!('INITIAL_SESSION', session); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('no_membership')).toBeTruthy();
  });

  it('shows an error rather than no membership when lookup fails', async () => {
    mocks.query.mockImplementation((table: string) => Promise.resolve(table === 'profiles'
      ? { data: null, error: null } : { data: null, error: { code: 'network' } }));
    render(<WorkspaceProvider><Status /></WorkspaceProvider>);
    await act(async () => { mocks.callback!('INITIAL_SESSION', session); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText(/所属情報を取得できませんでした/)).toBeTruthy();
    expect(screen.getByText('再試行')).toBeTruthy();
    expect(screen.queryByText('no_membership')).toBeNull();
  });

  it('allows retry and logout when the initial auth event never arrives', async () => {
    mocks.getSession.mockResolvedValue({ data: { session }, error: null });
    mocks.query.mockImplementation((table: string) => Promise.resolve({ data: table === 'profiles' ? null : [], error: null }));
    render(<WorkspaceProvider><Status /></WorkspaceProvider>);
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(screen.getByText(/タイムアウト/)).toBeTruthy();
    expect(screen.getByText('ログアウト')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('再試行')); });
    expect(screen.getByText('no_membership')).toBeTruthy();
  });

  it('ignores a lookup that completes after timeout and retry', async () => {
    let resolveMembers!: (value: unknown) => void;
    mocks.query.mockImplementation((table: string) => table === 'profiles'
      ? Promise.resolve({ data: null, error: null }) : new Promise(resolve => { resolveMembers = resolve; }));
    render(<WorkspaceProvider><Status /></WorkspaceProvider>);
    await act(async () => { mocks.callback!('INITIAL_SESSION', session); await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(screen.getByText(/タイムアウト/)).toBeTruthy();
    await act(async () => { resolveMembers({ data: [], error: null }); });
    expect(screen.getByText(/タイムアウト/)).toBeTruthy();
  });

  it('gives a newer lookup its own timeout even while an earlier lookup is pending', async () => {
    const pending: Array<(value: unknown) => void> = [];
    mocks.query.mockImplementation((table: string) => table === 'profiles'
      ? Promise.resolve({ data: null, error: null }) : new Promise(resolve => { pending.push(resolve); }));
    render(<WorkspaceProvider><Status /></WorkspaceProvider>);
    await act(async () => { mocks.callback!('INITIAL_SESSION', session); await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(14000); });
    await act(async () => { mocks.callback!('SIGNED_IN', session); await vi.advanceTimersByTimeAsync(0); });
    expect(pending).toHaveLength(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.queryByText(/タイムアウト/)).toBeNull();
    await act(async () => { pending[1]({ data: [], error: null }); });
    expect(screen.getByText('no_membership')).toBeTruthy();
    await act(async () => { pending[0]({ data: [], error: null }); });
    expect(screen.getByText('no_membership')).toBeTruthy();
  });

  it('does not replace a newer user workspace with a late response from another user', async () => {
    const pending: Array<(value: unknown) => void> = [];
    mocks.query.mockImplementation((table: string) => table === 'profiles'
      ? Promise.resolve({ data: null, error: null }) : new Promise(resolve => { pending.push(resolve); }));
    function IdentityStatus() {
      const { userId, currentOrg } = useWorkspace();
      return <div>{userId}:{currentOrg?.name}</div>;
    }
    const nextSession = syntheticSession('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 1, 'other-user');
    render(<WorkspaceProvider><IdentityStatus /></WorkspaceProvider>);
    await act(async () => { mocks.callback!('INITIAL_SESSION', session); await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { mocks.callback!('SIGNED_IN', nextSession); await vi.advanceTimersByTimeAsync(0); });
    expect(pending).toHaveLength(2);
    await act(async () => {
      pending[1]({ data: [{ role: 'owner', organizations: { id: 'org-b', name: 'Organization B' }, organization_member_roles: [] }], error: null });
    });
    expect(screen.getByText('other-user:Organization B')).toBeTruthy();
    await act(async () => {
      pending[0]({ data: [{ role: 'owner', organizations: { id: 'org-a', name: 'Organization A' }, organization_member_roles: [] }], error: null });
    });
    expect(screen.getByText('other-user:Organization B')).toBeTruthy();
    expect(screen.queryByText(/Organization A/)).toBeNull();
  });


  it('times out a newer pending lookup only after its own deadline', async () => {
    mocks.query.mockImplementation((table: string) => table === 'profiles'
      ? Promise.resolve({ data: null, error: null }) : new Promise(() => {}));
    render(<WorkspaceProvider><Status /></WorkspaceProvider>);
    await act(async () => { mocks.callback!('INITIAL_SESSION', session); await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(14000); });
    await act(async () => { mocks.callback!('SIGNED_IN', session); await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(14999); });
    expect(screen.queryByText(/タイムアウト/)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText(/タイムアウト/)).toBeTruthy();
  });

  it('does not restore a pending workspace after sign out', async () => {
    let resolveMembers!: (value: unknown) => void;
    mocks.query.mockImplementation((table: string) => table === 'profiles'
      ? Promise.resolve({ data: null, error: null }) : new Promise(resolve => { resolveMembers = resolve; }));
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
    render(<WorkspaceProvider><Status /></WorkspaceProvider>);
    await act(async () => { mocks.callback!('INITIAL_SESSION', session); await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { mocks.callback!('SIGNED_OUT', null); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('session_expired')).toBeTruthy();
    await act(async () => { resolveMembers({ data: [], error: null }); });
    expect(screen.getByText('session_expired')).toBeTruthy();
  });

  it('does not let a delayed sign-out check overwrite a newer sign-in', async () => {
    let resolveSession!: (value: unknown) => void;
    mocks.getSession.mockReturnValue(new Promise(resolve => { resolveSession = resolve; }));
    mocks.query.mockImplementation((table: string) => Promise.resolve({ data: table === 'profiles' ? null : [], error: null }));
    render(<WorkspaceProvider><Status /></WorkspaceProvider>);
    await act(async () => { mocks.callback!('SIGNED_OUT', null); await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { mocks.callback!('SIGNED_IN', session); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('no_membership')).toBeTruthy();
    await act(async () => { resolveSession({ data: { session: null }, error: null }); });
    expect(screen.getByText('no_membership')).toBeTruthy();
  });

  it('keeps a timeout visible when the initial event arrives late', async () => {
    render(<WorkspaceProvider><Status /></WorkspaceProvider>);
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    await act(async () => { mocks.callback!('INITIAL_SESSION', session); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText(/タイムアウト/)).toBeTruthy();
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('shows recovery when the sign-out session check fails', async () => {
    mocks.getSession.mockRejectedValue(new Error('network failure'));
    render(<WorkspaceProvider><Status /></WorkspaceProvider>);
    await act(async () => { mocks.callback!('SIGNED_OUT', null); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText(/セッションを確認できませんでした/)).toBeTruthy();
    expect(screen.getByText('再試行')).toBeTruthy();
    expect(screen.getByText('ログアウト')).toBeTruthy();
  });

  it('offers another retry when the session lookup returns an error', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: new Error('network failure') });
    render(<WorkspaceProvider><Status /></WorkspaceProvider>);
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    await act(async () => { fireEvent.click(screen.getByText('再試行')); });
    expect(screen.getByText(/所属情報を取得できませんでした/)).toBeTruthy();
    expect(screen.getByText('再試行')).toBeTruthy();
    expect(screen.queryByText('session_expired')).toBeNull();
  });

});

function NotificationReceiver({ active = () => true }: {active?: () => boolean}) {
  const { currentOrg, userId, selectWorkspaceForNotification, switchOrg, workspaceSelectionPending } = useWorkspace();
  const [result, setResult] = useState<boolean | null>(null);
  return <>
    <span>{currentOrg?.id}</span>
    <span>{workspaceSelectionPending ? '保護画面を保留' : '保護画面を表示'}</span>
    <button onClick={() => {
      if (userId && selectWorkspaceForNotification) {
        void selectWorkspaceForNotification({ organizationId: 'destination', userId, link: '/app/reports', isActive: active }).then(setResult);
      }
    }}>通知の事業所を確認</button>
    <button onClick={() => void switchOrg('manual')}>手動切替</button>
    <span>{result === null ? '復帰待ち' : result ? '確認済み' : '復帰可能'}</span>
  </>;
}

const sourceOrg = { role: 'owner', organizations: { id: 'source', name: 'Synthetic source' }, organization_member_roles: [] };
const destinationOrg = { ...sourceOrg, organizations: { id: 'destination', name: 'Synthetic destination' } };
const manualOrg = { ...sourceOrg, organizations: { id: 'manual', name: 'Synthetic manual' } };
const success = { ok: true, data: { success: true } };

function selectionFixture() {
  let persisted = 'source';
  mocks.getSession.mockResolvedValue({ data: { session }, error: null });
  mocks.query.mockImplementation((table: string) => Promise.resolve({
    data: table === 'profiles' ? { last_organization_id: persisted } : [sourceOrg, destinationOrg, manualOrg], error: null,
  }));
  mocks.select.mockImplementation(async (id: string) => { persisted = id; return success; });
  return { select: (id:string) => { persisted = id; }, persisted: () => persisted };
}
async function initialize(active?: () => boolean) {
  render(<WorkspaceProvider><NotificationReceiver active={active} /></WorkspaceProvider>);
  await act(async () => { mocks.callback!('INITIAL_SESSION', session); await vi.advanceTimersByTimeAsync(0); });
}
async function openNotification() {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '通知の事業所を確認' })); });
}

it('keeps the notification header and protects old route state until authoritative selection and clean navigation', async () => {
  const fixture = selectionFixture();
  let write!: () => void;
  mocks.select.mockImplementationOnce(() => new Promise(resolve => { write = () => { fixture.select('destination'); resolve(success); }; }));
  await initialize();
  await openNotification();
  expect(mocks.select).toHaveBeenCalledExactlyOnceWith('destination', 'user');
  expect(screen.getByText('source')).toBeTruthy();
  expect(screen.getByText('保護画面を保留')).toBeTruthy();
  expect(mocks.navigate).not.toHaveBeenCalled();
  await act(async () => { write(); });
  expect(screen.getByText('destination')).toBeTruthy();
  expect(screen.getByText('保護画面を保留')).toBeTruthy();
  expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith('/app/reports');
});

it('reconciles a saved selector after notification dismissal, without navigating to the dismissed record or writing again', async () => {
  const fixture = selectionFixture();
  let active = true;
  let write!: () => void;
  mocks.select.mockImplementationOnce(() => new Promise(resolve => { write = () => {fixture.select('destination');resolve(success);}; }));
  await initialize(() => active);
  await openNotification();
  active = false;
  await act(async () => { write(); });
  expect(fixture.persisted()).toBe('destination');
  expect(screen.getByText('destination')).toBeTruthy();
  expect(mocks.select).toHaveBeenCalledTimes(1);
  expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith('/app');
  expect(screen.getByText('復帰可能')).toBeTruthy();
});

it('serializes a newer manual workspace intent after an already in-flight notification write', async () => {
  const fixture = selectionFixture();
  let write!: () => void;
  mocks.select.mockImplementationOnce(() => new Promise(resolve => { write = () => {fixture.select('destination');resolve(success);}; }));
  await initialize();
  await openNotification();
  await act(async () => { fireEvent.click(screen.getByRole('button', {name:'手動切替'})); });
  expect(mocks.select).toHaveBeenCalledTimes(1);
  expect(screen.getByText('保護画面を保留')).toBeTruthy();
  await act(async () => { write(); });
  expect(mocks.select.mock.calls).toEqual([['destination','user'], ['manual','user']]);
  expect(fixture.persisted()).toBe('manual');
  expect(screen.getByText('manual')).toBeTruthy();
  expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith('/app');
});

it('keeps the verified old workspace and retry control when the write is denied', async () => {
  selectionFixture();
  mocks.select.mockResolvedValueOnce({ok:false,error:{code:'FORBIDDEN',message:'denied'}});
  await initialize();
  const button=screen.getByRole('button',{name:'通知の事業所を確認'});
  await openNotification();
  expect(screen.getByText('source')).toBeTruthy();
  expect(screen.getByText('保護画面を表示')).toBeTruthy();
  expect(screen.getByText('復帰可能')).toBeTruthy();
  expect(screen.getByRole('button',{name:'通知の事業所を確認'})).toBe(button);
  expect(mocks.navigate).not.toHaveBeenCalled();
});

it('does not expose the old protected route or resend when a successful write cannot be read back', async () => {
  selectionFixture();
  await initialize();
  mocks.query.mockResolvedValue({data:null,error:{code:'network'}});
  await openNotification();
  expect(screen.queryByText('source')).toBeNull();
  expect(screen.getByText(/事業所の選択状態を確認できませんでした/)).toBeTruthy();
  expect(mocks.select).toHaveBeenCalledTimes(1);
  expect(mocks.navigate).not.toHaveBeenCalled();
});

it('refuses to issue a selection write when the actual browser session differs from the captured recipient', async () => {
  selectionFixture();
  await initialize();
  mocks.getSession.mockResolvedValue({data:{session:{user:{id:'other-user'}}},error:null});
  await openNotification();
  expect(mocks.select).not.toHaveBeenCalled();
  expect(mocks.navigate).not.toHaveBeenCalled();
  expect(screen.queryByText('source')).toBeNull();
});

it.each(['SIGNED_IN', 'TOKEN_REFRESHED'] as const)(
  'reconciles an unresolved same-actor write across transient SIGNED_OUT then %s', async event => {
    const fixture = selectionFixture();
    let finish!: () => void;
    mocks.select.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => { fixture.select('destination'); resolve(success); };
    }));
    await initialize();
    await openNotification();
    expect(mocks.select).toHaveBeenCalledExactlyOnceWith('destination','user');
    await act(async () => {
      mocks.callback!('SIGNED_OUT', null);
      mocks.callback!(event, session);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByText('source')).toBeNull();
    expect(mocks.navigate).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    expect(fixture.persisted()).toBe('destination');
    expect(mocks.select).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith('/app');
    expect(screen.queryByText('source')).toBeNull();
  },
);

it('keeps the protected body withheld across A→B→A while the prior actor write is unsettled', async () => {
  const fixture = selectionFixture();
  let finish!: () => void;
  mocks.select.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => { fixture.select('destination'); resolve(success); };
  }));
  await initialize();
  await openNotification();
  const second = syntheticSession('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 1, 'other');
  mocks.getSession.mockResolvedValue({ data: { session: second }, error: null });
  await act(async () => { mocks.callback!('SIGNED_IN', second); await vi.advanceTimersByTimeAsync(0); });
  expect(screen.queryByRole('button', { name: '手動切替' })).toBeNull();
  expect(screen.queryByText('source')).toBeNull();
  expect(mocks.select).toHaveBeenCalledTimes(1);
  mocks.getSession.mockResolvedValue({ data: { session }, error: null });
  await act(async () => { mocks.callback!('SIGNED_IN', session); await vi.advanceTimersByTimeAsync(0); });
  expect(screen.queryByText('source')).toBeNull();
  await act(async () => { finish(); });
  expect(fixture.persisted()).toBe('destination');
  expect(mocks.select).toHaveBeenCalledExactlyOnceWith('destination','user');
  expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith('/app');
  expect(screen.queryByText('source')).toBeNull();
});

it('keeps the old body hidden after auth reconciliation times out on an unsettled write', async () => {
  const fixture = selectionFixture();
  let finish!: () => void;
  mocks.select.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => { fixture.select('destination'); resolve(success); };
  }));
  await initialize(); await openNotification();
  await act(async () => {
    mocks.callback!('SIGNED_OUT', null);
    mocks.callback!('SIGNED_IN', session);
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  expect(screen.queryByText('source')).toBeNull();
  expect(screen.getByText(/タイムアウト/)).toBeTruthy();
  await act(async () => { finish(); });
  expect(mocks.navigate).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', {name:'再試行'})); });
  expect(mocks.select).toHaveBeenCalledTimes(1);
  expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith('/app');
});

// Synthetic only: unsigned token payloads, mocked auth events, no external network.
function syntheticSession(sessionId: string, version: number, user = 'user'): Session {
  const token = [Buffer.from(JSON.stringify({alg:'none'})).toString('base64url'), Buffer.from(JSON.stringify({sub:user,session_id:sessionId,iat:version})).toString('base64url'), 'synthetic'].join('.');
  return {user:{id:user},access_token: token} as Session;
}
it.each([
  ['TOKEN_REFRESHED', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true],
  ['SIGNED_IN', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false],
] as const)('preserves pending result only within same session: %s %s', async (event, sid, retain) => {
  const old = syntheticSession('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 1);
  const next = syntheticSession(sid, 2);
  let settle!: () => void;
  const pending = new Promise<void>(resolve => { settle=resolve; });
  function PendingResult() {
    const {userId,currentOrg} = useWorkspace();
    const [result,setResult] = useState('fresh');
    return <div><span>{userId}:{currentOrg?.id}:{result}</span><button onClick={()=>{setResult('pending'); void pending.then(()=>setResult('old response needs readback'));}}>begin transition</button></div>;
  }
  mocks.query.mockImplementation((table: string) => Promise.resolve({data:table==='profiles'?null:[sourceOrg],error:null}));
  render(<WorkspaceProvider><PendingResult/></WorkspaceProvider>);
  await act(async()=>{mocks.callback!('INITIAL_SESSION',old);await vi.advanceTimersByTimeAsync(0);});
  await act(async()=>{fireEvent.click(screen.getByText('begin transition'));});
  expect(screen.getByText('user:source:pending')).toBeTruthy();
  await act(async()=>{mocks.callback!(event,next);await vi.advanceTimersByTimeAsync(0);});
  await act(async()=>{settle(); await pending;});
  if(retain) expect(screen.getByText('user:source:old response needs readback')).toBeTruthy();
  else expect(screen.getByText('user:source:fresh')).toBeTruthy();
});


it.each([
  ['missing', {user:{id:'user'},access_token:'synthetic.invalid.synthetic'} as Session],
  ['malformed',syntheticSession('not-a-session-id',2)],
  ['subject mismatch',{...syntheticSession('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',2,'other'),user:{id:'user'}} as Session],
] as const)('rejects %s session identity instead of inheriting old protected state', async (_kind, invalid) => {
  mocks.query.mockImplementation((table:string)=>Promise.resolve({data:table==='profiles'?null:[sourceOrg],error:null}));
  render(<WorkspaceProvider><Status/></WorkspaceProvider>);
  await act(async()=>{mocks.callback!('INITIAL_SESSION',session);await vi.advanceTimersByTimeAsync(0);});
  expect(screen.getByText('ready')).toBeTruthy();
  mocks.query.mockClear();
  await act(async()=>{mocks.callback!('SIGNED_IN',invalid);await vi.advanceTimersByTimeAsync(0);});
  expect(screen.getByText('session_expired')).toBeTruthy();
  expect(mocks.query).not.toHaveBeenCalled();
});

it('invalidates both active and issued one-shot return receipts at session change only', async()=>{
  mocks.query.mockImplementation((table:string)=>Promise.resolve({data:table==='profiles'?null:[sourceOrg],error:null}));
  render(<WorkspaceProvider><Status/></WorkspaceProvider>);
  await act(async()=>{mocks.callback!('INITIAL_SESSION',session);await vi.advanceTimersByTimeAsync(0);});
  const origin={userId:'user',organizationId:'source',clientId:'00000000-0000-4000-8000-000000000001',reportId:'00000000-0000-4000-8000-000000000002',draftKey:'00000000-0000-4000-8000-000000000003'};
  const filters={organizationId:'source',filterClientId:origin.clientId,filterStatus:'approved',filterShiftId:null,startDate:'2026-12-01',endDate:'2026-12-31',onlyPending:false,order:'asc' as const,orderBy:'start_at' as const};
  rememberStatisticsRecordReturn(origin,'2026-12');
  rememberReportListReturn(origin,filters,false,false);
  const stat=prepareStatisticsReadbackReturn(origin)!;
  const list=prepareReportListReadbackReturn(origin)!;
  const href=stat()!;
  const token=new URL(href,'https://example.test').searchParams.get('recordReturn');
  await act(async()=>{mocks.callback!('TOKEN_REFRESHED',syntheticSession('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',2));await vi.advanceTimersByTimeAsync(0);});
  expect(stat()).toBe(href);
  expect(list()).toContain('/app/reports?');
  await act(async()=>{mocks.callback!('SIGNED_IN',syntheticSession('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',3));await vi.advanceTimersByTimeAsync(0);});
  expect(stat()).toBeNull();
  expect(list()).toBeNull();
  expect(takeStatisticsRecordReturn(origin,token)).toBeNull();
  rememberStatisticsRecordReturn(origin,'2026-12');
  rememberReportListReturn(origin,filters,false,false);
  await act(async()=>{mocks.callback!('SIGNED_IN',session);await vi.advanceTimersByTimeAsync(0);});
  expect(completeStatisticsRecordReturn(origin)).toBeNull();
  expect(completeReportListReturn(origin)).toBeNull();
});


it('cancels the actual confirmation on changed session and retains it on same-session refresh', async () => {
  const answered = vi.fn();
  const write = vi.fn();
  function ConfirmAction() {
    const confirm = useConfirm();
    return <button onClick={() => { void confirm({
      title: '合成承認の確認', message: '合成対象', requireText: '確認', confirmText: '承認する',
    }).then(result => { answered(result); if (result) write(); }); }}>確認を開始</button>;
  }
  mocks.query.mockImplementation((table:string)=>Promise.resolve({data:table==='profiles'?null:[sourceOrg],error:null}));
  // Match the production layout: ConfirmProvider remains above workspace.
  render(<ConfirmProvider><WorkspaceProvider><ConfirmAction/></WorkspaceProvider></ConfirmProvider>);
  await act(async()=>{mocks.callback!('INITIAL_SESSION',session);await vi.advanceTimersByTimeAsync(0);});
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'確認を開始'}));});
  expect(screen.getByText('合成承認の確認')).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText('確認'),{target:{value:'確認'}});
  await act(async()=>{mocks.callback!('TOKEN_REFRESHED',syntheticSession('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',2));await vi.advanceTimersByTimeAsync(0);});
  expect(screen.getByText('合成承認の確認')).toBeTruthy();
  expect((screen.getByPlaceholderText('確認') as HTMLInputElement).value).toBe('確認');
  expect(answered).not.toHaveBeenCalled();
  const staleButton=screen.getByRole('button',{name:'承認する'});
  await act(async()=>{
    mocks.callback!('SIGNED_IN',syntheticSession('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',3));
    // A response in the same event turn must not authorize the old operation.
    fireEvent.click(staleButton);
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(answered).toHaveBeenCalledExactlyOnceWith(false);
  expect(write).not.toHaveBeenCalled();
  expect(screen.queryByText('合成承認の確認')).toBeNull();
  expect(screen.queryByPlaceholderText('確認')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'確認を開始'}));});
  expect((screen.getByPlaceholderText('確認') as HTMLInputElement).value).toBe('');
  fireEvent.change(screen.getByPlaceholderText('確認'),{target:{value:'確認'}});
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'承認する'}));await vi.advanceTimersByTimeAsync(500);});
  expect(answered.mock.calls).toEqual([[false],[true]]);
  expect(write).toHaveBeenCalledOnce();
});

it('settles superseded and unmounted actual confirmation promises once', async()=>{
  const answers = vi.fn();
  let request!: ReturnType<typeof useConfirm>;
  function Probe(){const confirm=useConfirm();useEffect(()=>{request=confirm;},[confirm]);return null;}
  const view=render(<ConfirmProvider><Probe/></ConfirmProvider>);
  await act(async()=>{void request({title:'旧確認',message:'旧内容'}).then(result=>answers('old',result));});
  const oldButton=screen.getByRole('button',{name:'OK'});
  await act(async()=>{
    void request({title:'新確認',message:'新内容'}).then(result=>answers('new',result));
    // The old render's handler must not settle the new pending request.
    fireEvent.click(oldButton);
  });
  expect(answers.mock.calls).toEqual([['old',false]]);
  expect(screen.getByText('新確認')).toBeTruthy();
  await act(async()=>{view.unmount();});
  expect(answers.mock.calls).toEqual([['old',false],['new',false]]);
});

// Opt-in accounting at the provider boundary. React uses virtual timers here,
// so wall-clock durations come from the monotonic host clock.
it.runIf(process.env.WORKSPACE_TIMING === '1')('measures synthetic workspace render and re-selection', async () => {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const now = () => Number(process.hrtime.bigint()) / 1e6;
  const samples = new Map<string, number[]>();
  const calls = new Map<string, number[]>();
  async function time(key: string, run: () => Promise<void>, warm: boolean) {
    mocks.getSession.mockClear();
    mocks.query.mockClear();
    mocks.select.mockClear();
    const start = now();
    await run();
    const duration = now() - start;
    const counts = [mocks.getSession.mock.calls.length, mocks.query.mock.calls.length, mocks.select.mock.calls.length];
    if (warm) { calls.set(key, counts); samples.set(key, []); }
    else {
      expect(counts).toEqual(calls.get(key));
      samples.get(key)!.push(duration);
    }
  }
  for (let i = 0; i <= 30; i++) {
    for (const size of (i % 2 ? [3, 1, 0, -1] : [-1, 0, 1, 3])) {
      selectionFixture();
      if (size <= 1) {
        mocks.query.mockImplementation(async table => ({
          data: table === 'profiles' ? null : size === 1 ? [sourceOrg] : [], error: null,
        }));
      }
      if (size < 0) mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
      await time('initial-' + size, async () => {
        render(<WorkspaceProvider><Status /><NotificationReceiver /></WorkspaceProvider>);
        await act(async () => {
          mocks.callback!('INITIAL_SESSION', size < 0 ? null : session);
          await vi.advanceTimersByTimeAsync(0);
        });
      }, i === 0);
      if (size < 0) expect(mocks.query).not.toHaveBeenCalled();
      else expect(screen.getByText(size === 0 ? 'no_membership' : 'ready')).toBeTruthy();
      if (size > 0) {
        await time('revisit-' + size, async () => {
          await act(async () => {
            mocks.callback!('SIGNED_IN', session);
            await vi.advanceTimersByTimeAsync(0);
          });
        }, i === 0);
        expect(screen.getByText('source')).toBeTruthy();
      }
      if (size === 3) {
        await time('switch', openNotification, i === 0);
        expect(screen.getByText('destination')).toBeTruthy();
        expect(mocks.select).toHaveBeenCalledOnce();
      }
      cleanup();
    }
  }
  // Remount only the route child. Compare two identical refresh intents
  // with coalescing at the caller, without changing the provider.
  let refresh!: () => Promise<void>;
  function RouteProbe() {
    const { refreshWorkspace, status, currentOrg, workspaceSelectionPending } = useWorkspace();
    useEffect(() => { refresh = refreshWorkspace; }, [refreshWorkspace]);
    return <button disabled={status !== 'ready' || workspaceSelectionPending}>{currentOrg?.id}</button>;
  }
  for (let i = 0; i <= 30; i++) {
    for (const coalesce of (i % 2 ? [true, false] : [false, true])) {
      selectionFixture();
      const view = render(<WorkspaceProvider><RouteProbe /></WorkspaceProvider>);
      expect(view.container.querySelector('button:enabled')).toBeNull();
      await act(async () => {
        mocks.callback!('INITIAL_SESSION', session);
        await vi.advanceTimersByTimeAsync(0);
      });
      await time(coalesce ? 'shared' : 'two', async () => {
        view.rerender(<WorkspaceProvider><RouteProbe key="return" /></WorkspaceProvider>);
        await act(async () => {
          const first = refresh();
          await Promise.all([first, coalesce ? first : refresh()]);
        });
        const button = view.container.querySelector('button');
        expect(button?.disabled).toBe(false);
        expect(button?.textContent).toBe('source');
      }, i === 0);
      cleanup();
    }
  }
  for (const [phase, times] of samples) {
    const sorted = [...times].sort((a,b) => a-b);
    console.info(JSON.stringify({ phase, calls: calls.get(phase), p50: sorted[14], p95: sorted[28], times }));
  }
}, 30000);
