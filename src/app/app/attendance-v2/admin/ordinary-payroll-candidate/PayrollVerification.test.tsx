// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import type { PayrollVerificationResult } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollVerificationWeb';
import { PayrollVerification } from './PayrollVerification';

const recordId = 'a0000000-0000-4000-8000-000000000006';
const summary = { documentKind: 'ordinary-calculation-nonpayment-v2' as const, sealVersion: 1, overtimeSeconds: 7200 };
const csv = 'document_kind,record_id,seal_version,worked_seconds,overtime_seconds,gross_yen\r\n'
  + summary.documentKind + ',' + recordId + ',1,36000,7200,17800\r\n';
const verified = { status: 'download' as const, csv, receipt: { ...summary, recordId } };

afterEach(() => {
  cleanup();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function retrieve(result: PayrollVerificationResult, legacy = false) {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const createObjectURL = vi.fn((blob: Blob) => {
    expect(blob.type).toBe('text/csv;charset=utf-8');
    return 'blob:synthetic';
  });
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL: vi.fn() }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const submit = vi.fn(async () => ({ ok: true as const, data: result }));
  render(<ThemeProvider theme={theme}><PayrollVerification reference="ABCD-1234-EF00" submitAction={submit}
    view={{ stage: 'retrieve', progress: 'pending', kind: 'initial', sealVersion: 1,
      outputSummary: legacy ? undefined : summary, canReauthenticateWithPassword: false, correction: null }}/>
  </ThemeProvider>);
  expect(document.body.textContent).not.toContain(recordId);
  if (!legacy) expect(document.body.textContent).toContain('時間外合計 7200 秒');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '発行済みの検証用CSVを取得する' })); });
  expect(submit).toHaveBeenCalledOnce();
  return { click, createObjectURL };
}

it('shows the T48 final record only after the checked download, keeping the same seal and overtime as the file', async () => {
  const { click, createObjectURL } = await retrieve(verified);
  expect(click).toHaveBeenCalledOnce();
  expect(await createObjectURL.mock.calls[0][0].text()).toBe(csv);
  expect(document.body.textContent).toContain('確定明細ID ' + recordId + '、勤怠締め版 1、時間外合計 7200 秒');
  expect(document.body.textContent).not.toContain('17800');
});

it.each([undefined, { ...verified.receipt, sealVersion: 2 }, { ...verified.receipt, overtimeSeconds: 14400 }])(
  'suppresses a missing or conflicting v2 receipt at the browser boundary (%j)', async receipt => {
    const { click } = await retrieve({ ...verified, receipt });
    expect(click).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain(recordId);
    expect(document.body.textContent).toContain('操作結果を確認できません');
  });

it('continues to download an old file without adding a receipt or overtime', async () => {
  const legacy = 'document_kind,record_id,worked_seconds,gross_yen\r\nordinary-calculation-nonpayment-v1,' + recordId + ',36000,17800\r\n';
  const { click, createObjectURL } = await retrieve({ status: 'download', csv: legacy }, true);
  expect(click).toHaveBeenCalledOnce();
  expect(await createObjectURL.mock.calls[0][0].text()).toBe(legacy);
  expect(document.body.textContent).not.toContain(recordId);
  expect(document.body.textContent).not.toContain('時間外合計');
});
