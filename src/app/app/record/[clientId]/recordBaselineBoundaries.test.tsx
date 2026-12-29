// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { buildSavePayload, toReviewRow } from '@/hooks/aiImport/transforms';
import { attributeStatisticsStaff } from '@/utils/statisticsStaffAttribution';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const START_UTC = '2026-12-14T00:00:00.000Z'; // 09:00 JST
const STANDARD_END_UTC = '2026-12-14T01:00:00.000Z'; // 10:00 JST
const LONG_END_UTC = '2026-12-14T01:30:00.000Z'; // 10:30 JST

// datetime-local controls render the worker's local clock, which is UTC in CI.
// The input/display check adapts to that clock; the expected save payload stays pinned to UTC.
function formLocalTime(instant: string): string {
  const fields = new Intl.DateTimeFormat('en-US', {
    calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(instant));
  const { year, month, day, hour, minute } = Object.fromEntries(fields.map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

const fixture = vi.hoisted(() => ({
  search: 'draftKey=baseline-draft&reportId=record-fixture',
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn() },
  switched: false,
  confirm: vi.fn(),
  toast: vi.fn(),
  save: vi.fn(),
  transition: vi.fn(),
  status: "draft",
  reportError: null as {code: string; message: string} | null,
  sourceRows: {} as Record<string, unknown>,
  suggestShifts: vi.fn(),
  provenance: vi.fn(),
  provenanceEq: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ clientId: 'client-fixture' }),
  useRouter: () => fixture.router,
  useSearchParams: () => new URLSearchParams(fixture.search),
}));
vi.mock('@/context/WorkspaceContext', async () => {
  const { FULL_PERMISSIONS } = await import('@/utils/permissions');
  const workspace = { id: 'org-fixture', role: 'owner', effectivePermissions: FULL_PERMISSIONS };
  const second = { ...workspace, id: 'second-org-fixture' };
  return { useWorkspace: () => ({ currentOrg: fixture.switched ? second : workspace, loading: false, userId: 'user-fixture' }) };
});
vi.mock('@/context/FeatureFlagsContext', () => ({
  useFeatureFlags: () => ({ aiImportEnabled: false, reportImageRecoveryEnabled: false }),
}));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: vi.fn(() => fixture.confirm) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: fixture.toast }) }));
vi.mock('@/components/record/McpRemandReason', () => ({ McpRemandReason: () => null }));
vi.mock('@/app/actions/reports', () => ({
  auditReportView: vi.fn().mockResolvedValue({ ok: true, data: {} }),
  getReportImages: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  loadReportAutosave: vi.fn().mockResolvedValue({ ok: true, data: null }),
  saveReportAutosave: vi.fn().mockResolvedValue({ ok: true, data: { revision: 1 } }),
  discardReportAutosave: vi.fn().mockResolvedValue({ ok: true, data: {} }),
  saveReport: fixture.save,
  transitionReports: fixture.transition,
}));
vi.mock('@/app/actions/reportShifts', () => ({
  getLinkedShifts: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  getShiftSuggestions: fixture.suggestShifts,
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const rows: Record<string, unknown> = {
        clients: { id: 'client-fixture', name: '合成利用者' },
        form_templates: { schema: [{ id: 'note', label: '支援メモ', type: 'text', required: true }] },
        staffs: [{ id: 'staff-fixture', name: '合成担当者', user_id: 'user-fixture' }],
        service_types: [], staff_roles: [], assignments: [],
        reports: {
          id: 'record-fixture', status: fixture.status, current_version: 2,
          start_at: START_UTC, end_at: STANDARD_END_UTC,
        },
        report_values: { data: {
          note: '訪問メモ', service_time: '1', travel_time: '0.5',
          travel_expenses: [{ staff_id: 'staff-fixture', method: 'none', amount_yen: 0 }],
        } },
        report_actual_staffs: [{ staff_id: 'staff-fixture', staff_role_id: null, staff: { name: '合成担当者' } }],
        ai_import_provenance: null,
        ...fixture.sourceRows,
      };
      if (!(table in rows)) throw new Error(`Unexpected data source in the unit fixture: ${table}`);
      const response = table === 'ai_import_provenance'
        ? fixture.provenance() as Promise<{ data: unknown; error: unknown }>
        : table === "reports" && fixture.reportError ? Promise.resolve({ data: null, error: fixture.reportError })
          : Promise.resolve({ data: rows[table], error: null });
      const query = {
        select: () => query, eq: (...args: unknown[]) => {
          if (table === 'ai_import_provenance') fixture.provenanceEq(...args);
          return query;
        }, is: () => query, order: () => query,
        single: () => response, maybeSingle: () => response, then: response.then.bind(response),
      };
      return query;
    },
  },
}));

import RecordPage from './page';

beforeEach(() => {
  vi.clearAllMocks();
  fixture.status = "draft";
  fixture.reportError = null;
  fixture.switched = false;
  fixture.sourceRows = {};
  fixture.confirm.mockResolvedValue(true);
  fixture.provenance.mockReset().mockResolvedValue({ data: null, error: null });
  fixture.save.mockResolvedValue({
    ok: true, data: { reportId: 'record-fixture', revisionId: 'fixture-revision', version: 3, replayed: false },
  });
  // The actual optional suggestion request is invoked but never completes.
  fixture.suggestShifts.mockImplementation(() => new Promise<never>(() => {}));
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('No network allowed in this fixture'); }));
});
afterEach(() => { fixture.search = 'draftKey=baseline-draft&reportId=record-fixture'; cleanup(); vi.unstubAllGlobals(); });

async function openExistingForm() {
  render(<RecordPage />);
  const start = await screen.findByLabelText('開始日時', { exact: true }) as HTMLInputElement;
  const end = screen.getByLabelText('終了日時', { exact: true }) as HTMLInputElement;
  const service = screen.getByLabelText('サービス提供') as HTMLInputElement;
  await waitFor(() => expect(fixture.suggestShifts).toHaveBeenCalledExactlyOnceWith('org-fixture', 'record-fixture'));
  expect(start.value).toBe(formLocalTime(START_UTC));
  expect(end.value).toBe(formLocalTime(STANDARD_END_UTC));
  expect(service.value).toBe('1');
  expect(screen.getByLabelText('移動')).toHaveProperty('value', '0.5');
  expect(screen.queryByLabelText(/直行|直帰|支給枠|請求/)).toBeNull();
  expect(fixture.provenanceEq).toHaveBeenCalledExactlyOnceWith('report_id', 'record-fixture');
  return { end, service };
}

describe.each([
  { name: 'route-neutral, zero reimbursement', endUtc: STANDARD_END_UTC, hours: '1' },
  { name: 'X01 provision duration only (no quota input)', endUtc: LONG_END_UTC, hours: '1.5' },
])('$name', ({ endUtc, hours }) => {
  it.each([
    { button: '下書き', status: 'draft', feedback: '下書きを保存しました', confirms: 0 },
    { button: '送信', status: 'pending', feedback: '記録を送信しました', confirms: 1 },
  ])('passes the original form data to $status while optional shift suggestions are pending', async ({ button, status, feedback, confirms }) => {
    const { end, service } = await openExistingForm();
    fireEvent.change(end, { target: { value: formLocalTime(endUtc) } });
    fireEvent.change(service, { target: { value: hours } });
    fireEvent.click(screen.getByRole('button', { name: button }));

    await waitFor(() => expect(fixture.toast).toHaveBeenCalledWith(feedback, 'success'));
    expect(fixture.confirm).toHaveBeenCalledTimes(confirms);
    expect(fixture.save).toHaveBeenCalledExactlyOnceWith({
      organizationId: 'org-fixture', reportId: 'record-fixture', clientId: 'client-fixture',
      startAt: START_UTC, endAt: endUtc, status,
      shiftId: null, segmentId: null, actualServiceTypeId: null,
      actualStaffs: [{ staff_id: 'staff-fixture', staff_role_id: null }],
      values: {
        note: '訪問メモ', _helpers: ['合成担当者'], service_time: hours, travel_time: '0.5',
        travel_expenses: [{ staff_id: 'staff-fixture', staff_name: '合成担当者', method: 'none', amount_yen: 0 }], travel_cost_yen: 0,
      },
      expectedVersion: 2, idempotencyKey: expect.any(String),
    });
    if (status === 'pending') expect(fixture.router.push).toHaveBeenCalledExactlyOnceWith('/app/record');
    else expect(fixture.router.push).not.toHaveBeenCalled();
  });
});

describe('record submission cancellation (#742)', () => {
  it.each(['unmount', 'organization', 'success'])('does not restore the previous trigger on %s', async change => {
    let respond!: (accepted: boolean) => void;
    fixture.confirm.mockImplementationOnce(() => new Promise<boolean>(resolve => { respond = resolve; }));
    const view = render(<RecordPage />);
    const submit = await screen.findByRole('button', { name: '送信' });
    const focus = vi.spyOn(submit, 'focus');
    fireEvent.click(submit);
    await waitFor(() => expect(fixture.confirm).toHaveBeenCalledOnce());
    if (change === 'organization') {
      fixture.switched = true;
      view.rerender(<RecordPage />);
    } else if (change === 'unmount') {
      view.unmount();
    }
    await act(async () => { respond(change === 'success'); });
    expect(fixture.save).toHaveBeenCalledTimes(change === 'success' ? 1 : 0);
    expect(focus).not.toHaveBeenCalled();
  });

  it.each([
    { input: 'pointer', dismissal: 'Escape' },
    { input: 'pointer', dismissal: 'キャンセル' },
    { input: 'keyboard', dismissal: 'Escape' },
    { input: 'keyboard', dismissal: 'キャンセル' },
  ])('returns to submit after $input and $dismissal', async ({ input, dismissal }) => {
    const provider = await vi.importActual<typeof import('@/components/ui/ConfirmProvider')>('@/components/ui/ConfirmProvider');
    const { useConfirm } = await import('@/components/ui/ConfirmProvider');
    vi.mocked(useConfirm).mockImplementation(provider.useConfirm);
    try {
      render(<provider.ConfirmProvider><RecordPage /></provider.ConfirmProvider>);
      const submit = await screen.findByRole('button', { name: '送信' });
      if (input === 'keyboard') {
        const { userEvent } = await import('@testing-library/user-event');
        submit.focus();
        await userEvent.keyboard('{Enter}');
      } else {
        // Pointer activation does not focus buttons in every browser.
        fireEvent.click(submit);
      }
      const dialog = await screen.findByRole('dialog');
      if (dismissal === 'Escape') fireEvent.keyDown(dialog, { key: 'Escape' });
      else fireEvent.click(screen.getByRole('button', { name: dismissal }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(submit).toHaveProperty('disabled', false));
      expect(fixture.save).not.toHaveBeenCalled();
      expect(screen.getByLabelText('サービス提供')).toHaveProperty('value', '1');
      await waitFor(() => expect(document.activeElement?.tagName).toBe('BUTTON'));
      expect(document.activeElement).toBe(submit);
    } finally {
      vi.mocked(useConfirm).mockReset();
    }
  });
});

describe('AI provenance is an optional record notice', () => {
  const unavailable = 'AI下書きかどうかを確認できませんでした。原本がある場合は、送信・承認前に照合してください。';

  it.each([
    { name: 'a read-access error', reject: false },
    { name: 'a rejected transport promise', reject: true },
  ])('shows a fixed warning for $name without changing the submit workflow', async ({ reject }) => {
    const sensitiveText = 'synthetic detail that must not be rendered';
    if (reject) fixture.provenance.mockRejectedValue(new Error(sensitiveText));
    else fixture.provenance.mockResolvedValue({ data: null, error: { code: '42501', message: sensitiveText } });
    await openExistingForm();

    const warning = await screen.findByText(unavailable);
    expect(warning.closest('[role="alert"]')).not.toBeNull();
    expect(screen.queryByText(sensitiveText)).toBeNull();
    const submit = screen.getByRole('button', { name: '送信' });
    expect(submit).toHaveProperty('disabled', false);
    fireEvent.click(submit);
    await waitFor(() => expect(fixture.toast).toHaveBeenCalledWith('記録を送信しました', 'success'));
    expect(fixture.confirm).toHaveBeenCalledTimes(1);
    expect(fixture.save).toHaveBeenCalledTimes(1);
    expect(fixture.router.push).toHaveBeenCalledExactlyOnceWith('/app/record');
  });

  it('keeps confirmed AI provenance distinct from unavailable and no provenance', async () => {
    fixture.provenance.mockResolvedValue({ data: { report_id: 'record-fixture' }, error: null });
    await openExistingForm();
    expect((await screen.findByText(/AIが紙の記録から作成した下書きです/)).closest('[role="alert"]')).not.toBeNull();
    expect(screen.queryByText(unavailable)).toBeNull();
  });

  it('does not interpret an unexpected response as confirmed provenance', async () => {
    fixture.provenance.mockResolvedValue({ data: { report_id: 'different-report' }, error: null });
    await openExistingForm();
    expect(await screen.findByText(unavailable)).not.toBeNull();
    expect(screen.queryByText(/different-report|AIが紙の記録から作成した下書きです/)).toBeNull();
  });

  it('does not warn or add confirmation when no provenance was found', async () => {
    await openExistingForm();
    expect(screen.queryByText(unavailable)).toBeNull();
    expect(screen.queryByText(/AIが紙の記録から作成した下書きです/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '下書き' }));
    await waitFor(() => expect(fixture.toast).toHaveBeenCalledWith('下書きを保存しました', 'success'));
    expect(fixture.confirm).not.toHaveBeenCalled();
    expect(fixture.save).toHaveBeenCalledTimes(1);
  });

  it('does not wait for the provenance lookup before an existing draft can be submitted', async () => {
    fixture.provenance.mockImplementation(() => new Promise<never>(() => {}));
    await openExistingForm();
    expect(screen.queryByText(unavailable)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '送信' }));
    await waitFor(() => expect(fixture.toast).toHaveBeenCalledWith('記録を送信しました', 'success'));
    expect(fixture.confirm).toHaveBeenCalledTimes(1);
    expect(fixture.save).toHaveBeenCalledTimes(1);
  });
});

// Notification links may include a draft key. MCP single/batch and direct
// links without one enter the same route, so exercise that input only once.
describe.each([
  { origin: 'notification', search: 'reportId=record-fixture&draftKey=notification-key' },
  { origin: 'MCP detail / direct', search: 'reportId=record-fixture' },
])('review from $origin without a list predecessor (#772)', ({ search }) => {
  it.each([
    { status: 'pending', button: '承認', operation: 'approve' },
    { status: 'approved', button: '承認取消', operation: 'remand' },
    { status: 'pending', button: '閉じる', operation: null },
  ])('uses the permitted list after $button', async ({ status, button, operation }) => {
    fixture.search = search;
    fixture.status = status;
    if (operation) fixture.transition.mockResolvedValueOnce({ ok: true, data: { success: true, updated: 1 } });
    render(<RecordPage />);
    const trigger = await screen.findByRole('button', { name: button });
    trigger.focus();
    fireEvent.click(trigger);
    if (operation) {
      await waitFor(() => expect(fixture.router.push).toHaveBeenCalledExactlyOnceWith('/app/reports'));
      expect(fixture.transition).toHaveBeenCalledExactlyOnceWith('org-fixture', ['record-fixture'], operation);
    } else {
      await waitFor(() => expect(fixture.router.replace).toHaveBeenLastCalledWith('/app/reports'));
      expect(fixture.transition).not.toHaveBeenCalled();
    }
    expect(fixture.router.back).not.toHaveBeenCalled();
    expect(fixture.save).not.toHaveBeenCalled();
  });
});

describe('approval response recovery on the record form', () => {
  it.each(['lost', 'missing receipt'])('hides stale form actions after approval (%s) and reads back without resending', async reason => {
    fixture.status = 'pending';
    if (reason === 'lost') fixture.transition.mockRejectedValueOnce(new Error('response lost'));
    else fixture.transition.mockResolvedValueOnce({ ok: true });
    render(<RecordPage />);
    fireEvent.click(await screen.findByRole('button', { name: '承認' }));
    const notice = (await screen.findByText(/同じ操作を再送せず/)).closest('[role="alert"]');
    expect(document.activeElement).toBe(notice);
    const read = screen.getByRole('button', { name: '現在の記録を確認' });
    expect(read.getAttribute('aria-describedby')).toBe(notice?.id);
    expect(notice?.contains(read)).toBe(false);
    expect(screen.queryByRole('button', { name: '承認' })).toBeNull();
    expect(screen.queryByRole('button', { name: '変更を保存' })).toBeNull();
    fixture.status = 'approved';
    fireEvent.click(read);
    await screen.findByText(/最新の記録を読み込みました/);
    expect(screen.getByRole('button', { name: '承認取消' })).toBeTruthy();
    expect(fixture.transition).toHaveBeenCalledOnce();
    expect(fixture.router.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '元の一覧へ戻る' }));
    expect(fixture.router.push).toHaveBeenCalledExactlyOnceWith('/app/reports');
  });
  it('blocks a second remand if the receipt does not confirm the change', async () => {
    fixture.status = 'approved';
    fixture.transition.mockResolvedValueOnce({ ok: true, data: { success: false, updated: 1 } });
    render(<RecordPage />);
    fireEvent.click(await screen.findByRole('button', { name: '承認取消' }));
    await screen.findByText(/同じ操作を再送せず/);
    expect(screen.queryByRole('button', { name: '承認取消' })).toBeNull();
    expect(fixture.transition).toHaveBeenCalledOnce();
    expect(fixture.router.push).not.toHaveBeenCalled();
  });

  it.each([['PGRST301', true], ['PGRST302', true], ['42501', false]] as const)
  ('shows safe recovery for raw readback access error %s', async (code, expired) => {
    fixture.status = 'pending';
    fixture.transition.mockRejectedValueOnce(new Error('response lost'));
    render(<RecordPage />);
    fireEvent.click(await screen.findByRole('button', { name: '承認' }));
    await screen.findByText(/同じ操作を再送せず/);
    fixture.reportError = { code, message: 'private provider detail' };
    fireEvent.click(screen.getByRole('button', { name: '現在の記録を確認' }));
    await screen.findByText(expired ? /セッションを確認できません/ : /権限がありません/);
    expect(Boolean(screen.queryByRole('button', { name: 'ログアウトしてやり直す' }))).toBe(expired);
    expect(screen.queryByRole('button', { name: '再試行' })).toBeNull();
    expect(screen.queryByText(/private provider detail/)).toBeNull();
    expect(screen.queryByRole('button', { name: '承認' })).toBeNull();
    expect(fixture.transition).toHaveBeenCalledOnce();
  });

  it.each([
    { before: 'pending', after: 'pending', action: '承認', save: '変更を保存', code: 'VERSION_CONFLICT', message: '内容が更新されています' },
    { before: 'approved', after: 'remanded', action: '承認取消', save: '下書き', code: 'SESSION_EXPIRED', message: '再ログインしてください' },
  ])('keeps later $code feedback and the edit after reading $after', async ({ before, after, action, save, code, message }) => {
    fixture.status = before;
    fixture.transition.mockRejectedValueOnce(new Error('response lost'));
    fixture.save.mockResolvedValueOnce({ ok: false, error: { code, message } });
    render(<RecordPage />);
    fireEvent.click(await screen.findByRole('button', { name: action }));
    const read = await screen.findByRole('button', { name: '現在の記録を確認' });
    fixture.status = after;
    fireEvent.click(read);
    const exit = await screen.findByRole('button', { name: '元の一覧へ戻る' }) as HTMLButtonElement;
    expect(screen.queryByText(/同じ操作を再送せず/)).toBeNull();
    expect(exit.disabled).toBe(false);
    const note = screen.getByLabelText(/支援メモ/) as HTMLInputElement;
    fireEvent.change(note, { target: { value: '再確認後の変更' } });
    expect(exit.disabled).toBe(true);
    fireEvent.click(exit);
    fireEvent.click(screen.getByRole('button', { name: save }));
    await screen.findByText(message);
    expect(!!screen.queryByRole('button', { name: 'ログアウトしてやり直す' })).toBe(code === 'SESSION_EXPIRED');
    expect(note.value).toBe('再確認後の変更');
    expect(exit.disabled).toBe(true);
    expect(fixture.save).toHaveBeenCalledOnce();
    expect(fixture.confirm).toHaveBeenCalledOnce();
    expect(fixture.transition).toHaveBeenCalledOnce();
    expect(fixture.router.push).not.toHaveBeenCalled();
  });

  it('waits for an unchanged pending record save before allowing return', async () => {
    fixture.status = 'pending';
    fixture.transition.mockRejectedValueOnce(new Error('response lost'));
    let finish!: () => void;
    fixture.save.mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve({ ok: true, data: { success: true, reportId: 'record-fixture', revisionId: 'v3', version: 3, replayed: false } });
    }));
    render(<RecordPage />);
    fireEvent.click(await screen.findByRole('button', { name: '承認' }));
    fireEvent.click(await screen.findByRole('button', { name: '現在の記録を確認' }));
    const exit = await screen.findByRole('button', { name: '元の一覧へ戻る' }) as HTMLButtonElement;
    fireEvent.click(screen.getByRole('button', { name: '変更を保存' }));
    await waitFor(() => expect(fixture.save).toHaveBeenCalledOnce());
    expect(exit.disabled).toBe(true);
    fireEvent.click(exit);
    expect(fixture.router.push).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(exit.disabled).toBe(false));
    fireEvent.click(exit);
    expect(fixture.router.push).toHaveBeenCalledExactlyOnceWith('/app/reports');
    expect(fixture.transition).toHaveBeenCalledOnce();
  });

});

describe('Web AI import staff attribution (#760)', () => {
  const clients = [{ id: 'client-fixture', name: '合成利用者' }];
  const staffs = ['staff-1', 'staff-2'].map(id => ({ id, name: '同名職員' }));
  function candidate(ids: string[], names = ['同名職員']) {
    return toReviewRow('row', {
      meta: {
        date: '2026-12-14', start_at: '09:00', end_at: '10:00',
        client_name: clients[0].name, client_id_candidate: clients[0].id,
        helper_names: names, helper_id_candidates: ids,
      },
      values: { note: '訪問メモ', service_time: '1', travel_time: '0.5' },
      confidence: 'high', warnings: [],
    }, 0, [], [], clients, staffs);
  }

  it('observes the draft boundary before any formal submission', () => {
    const save = (row: ReturnType<typeof candidate>) => buildSavePayload(row, 'org-fixture', clients, staffs);
    expect(() => save(candidate([], ['該当なし']))).toThrow('スタッフが未選択');
    const byName = candidate([]);
    expect(byName.helperId).toBe('staff-1');
    const multiple = candidate(['staff-2', 'staff-1'], ['同名職員', '同名職員']);
    expect(multiple.helperId).toBe('staff-2');
    const corrected = save({ ...byName, helperId: 'staff-2' });
    expect(corrected).toEqual(save(byName));
    expect(save(multiple)).toEqual(corrected);
    expect(corrected).not.toHaveProperty('actualStaffs');
  });

  it.each([
    { legacy: false, ids: ['staff-2'] },
    { legacy: true, ids: ['staff-2', 'staff-1'] },
  ])('requires explicit selection after a name-only draft (legacy=$legacy)', async ({ legacy, ids }) => {
    const draft = buildSavePayload(candidate(['staff-2']), 'org-fixture', clients, staffs);
    fixture.sourceRows = {
      staffs, report_actual_staffs: [], report_values: { data: draft.values },
    };
    if (!legacy) fixture.provenance.mockResolvedValue({ data: { report_id: 'record-fixture' }, error: null });
    await openExistingForm();
    expect(screen.getByText(/未確認の氏名（職員ID未確定）：同名職員/)).toBeTruthy();
    const submit = screen.getByRole('button', { name: '送信' });
    fireEvent.click(submit);
    await screen.findByText('担当スタッフを選択してください');
    expect(fixture.save).not.toHaveBeenCalled();
    const field = screen.getByRole('combobox', { name: '担当スタッフ' });
    fireEvent.mouseDown(field);
    for (const id of ids) fireEvent.click(await screen.findByRole('option', { name: `同名職員（職員ID: ${id}）` }));
    fireEvent.keyDown(field, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: '選択した担当スタッフで確定' }));
    for (const amount of screen.getAllByLabelText("精算額")) fireEvent.change(amount, { target: { value: "0" } });
    fireEvent.click(submit);
    await waitFor(() => expect(fixture.save).toHaveBeenCalledOnce());
    const [submitted] = fixture.save.mock.calls[0];
    expect(submitted.status).toBe('pending');
    expect(submitted.actualStaffs).toEqual(ids.map(staff_id => ({ staff_id, staff_role_id: null })));
    // Simulate joined rows using the submitted IDs. No DB write or RPC is exercised.
    const result = attributeStatisticsStaff({
      rawShifts: [], internalWorkRecords: [],
      rawReports: [{
        id: submitted.reportId, report_values: [{ data: submitted.values }],
        report_actual_staffs: submitted.actualStaffs.map(({ staff_id }: { staff_id: string }) => ({
          staff_id, staff: staffs.find(staff => staff.id === staff_id),
        })),
      }],
    });
    expect(result.resolved.map(person => person.staffId).sort()).toEqual([...ids].sort());
  });
});
