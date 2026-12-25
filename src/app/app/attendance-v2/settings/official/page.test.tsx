import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTheme } from '@mui/material/styles';
import { ThemeProvider } from '@/components/ui/mui';
import OfficialSettings from './page';
import ReviewSettings from './review/[decisionId]/page';
import type { OfficeSourceOutcome } from './review/[decisionId]/ConfirmOfficeSource';

const mocks = vi.hoisted(() => ({
  runtime: vi.fn(), read: vi.fn(), review: vi.fn(), confirm: vi.fn(),
  noPage: vi.fn(() => { throw new Error('synthetic not found'); }),
  form: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound:mocks.noPage }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted:mocks.runtime }));
vi.mock('@/app/actions/attendanceV2OfficeSourceSelection', () => ({
  readAttendanceV2OfficeSourceSelection:mocks.read, reviewAttendanceV2OfficeSourceSelection:mocks.review,
  confirmAttendanceV2OfficeSourceSelection:mocks.confirm,
}));
vi.mock('./review/[decisionId]/ConfirmOfficeSource', () => ({ ConfirmOfficeSource: ({ action }: {
  action: (previous: OfficeSourceOutcome, data: FormData) => Promise<OfficeSourceOutcome>;
}) => { mocks.form(action); return <button type="button">合成本人確認</button>; } }));

const id = (i: number) => `21000000-5000-4000-8000-${i.toString().padStart(12,'0')}`;
const query = { organizationId:id(1), officeId:id(2), date:'2027-02-10' };
const approvedAt = '2027-02-03T10:00:00Z';
const ruleRevisionId = id(4);
const reference = { organizationId:query.organizationId, decisionId:id(32), reviewId:id(42) };
const receipt = { ...reference, officeId:query.officeId, officeLabel:'合成事業所', sourceSelection:'care_records', previousSource:'manual',
  supersedesRevision:5, stage:'apply', approvalBasisId:id(9), from:'2027-02-01', until:'2027-03-01', approvedAt, reviewExpiresAt:'2027-02-04T10:00:00Z', ruleRevisionId,
  canReauthenticateWithPassword:true } as const;
const reviewProps = { params:Promise.resolve({ decisionId:reference.decisionId }), searchParams:Promise.resolve({ organizationId:query.organizationId }) };
const web = (element: React.ReactNode) => renderToStaticMarkup(<ThemeProvider theme={createTheme()}>{element}</ThemeProvider>);

describe('formal site source settings Web', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.runtime.mockReturnValue(true);
    mocks.confirm.mockResolvedValue({ status:'applied' });
    mocks.review.mockResolvedValue({ status:'ready', review:receipt });
  });

  it('does not open either route when the existing business switch is off', async () => {
    mocks.runtime.mockReturnValue(false);
    await expect(OfficialSettings({ searchParams:Promise.resolve(query) })).rejects.toThrow('synthetic not found');
    await expect(ReviewSettings(reviewProps)).rejects.toThrow('synthetic not found');
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it('leaves unauthorized or unknown scope invisible and does not offer confirmation when held', async () => {
    mocks.read.mockResolvedValue({ status:'denied' });
    mocks.review.mockResolvedValue({ status:'held' });
    await expect(OfficialSettings({ searchParams:Promise.resolve(query) })).rejects.toThrow('synthetic not found');
    const html = web(await ReviewSettings(reviewProps));
    expect(html).toContain('承認票の確認を続けられません');
    expect(html).not.toContain(receipt.officeLabel);
    expect(mocks.form).not.toHaveBeenCalled();
  });

  it('shows an explicit unset state only for the confirmed organization, office and date', async () => {
    const selected = { organizationId:query.organizationId, officeId:query.officeId, onDate:query.date };
    mocks.read.mockResolvedValue({ status:'unconfigured', ...selected, history:[] });
    const html = web(await OfficialSettings({ searchParams:Promise.resolve(query) }));
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith(selected);
    expect(html).toContain('この日に適用される正式な出典設定は未登録です');
    expect(html).toContain('name="date"');
    expect(html).not.toContain('規程版参照');
    mocks.read.mockResolvedValue({ status:'held' });
    expect(web(await OfficialSettings({ searchParams:Promise.resolve(query) }))).not.toContain('未登録');
  });

  it('separates issuance and applicability and shows no write control on the read-only page', async () => {
    const period = { from:'2027-02-01', until:'2027-03-01' };
    mocks.read.mockResolvedValue({ status:'configured', organizationId:query.organizationId, officeId:query.officeId,
      onDate:query.date, officeLabel:receipt.officeLabel, sourceSelection:'care_records', selectionRevision:6, headVersion:6, ...period,
      history:[{ revision:6, ...period, sourceSelection:'care_records', approvedAt, recordedAt:'2027-02-04T10:00:00Z', ruleRevisionId }] });
    const html = web(await OfficialSettings({ searchParams:Promise.resolve(query) }));
    expect(html).toContain('2027-03-01 の前日まで');
    expect(html).toContain('承認：');
    expect(html).toContain('／登録：');
    expect(html).toContain('規程版参照');
    expect(html).not.toContain('現在のパスワード');
  });

  it('binds only the shown receipt; posted replacement values and identifiers cannot change it', async () => {
    const html = web(await ReviewSettings(reviewProps));
    expect(html).toContain('変更後：提供記録等');
    expect(html).toContain('手入力（版 5）');
    expect(html).not.toContain(reference.reviewId);
    const form = new FormData(); form.set('intent','confirm-office-source'); form.set('password','synthetic no secret');
    form.set('sourceSelection','clock'); form.set('decisionId',id(87)); form.set('reviewId',id(88));
    expect(await mocks.form.mock.calls[0][0]('review',form)).toBe('applied');
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith({ ...reference, stage:'apply', password:'synthetic no secret' });
    form.append('password','duplicate');
    expect(await mocks.form.mock.calls[0][0]('review',form)).toBe('denied');
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
  });
});
