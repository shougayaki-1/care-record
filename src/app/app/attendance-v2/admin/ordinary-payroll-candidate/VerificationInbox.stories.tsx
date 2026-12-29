import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import createCache, { type EmotionCache } from '@emotion/cache';
import { CacheProvider } from '@emotion/react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { CssBaseline, ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import type { ExternalVerificationView } from '@/features/attendance-v2/ordinary-payroll-candidate/externalPayrollVerificationWeb';
import { VerificationInboxScreen, VerificationLinks } from './VerificationInbox';
import { PayrollVerification } from './PayrollVerification';
import { ExternalPayrollVerification } from './ExternalPayrollVerification';
import { ORDINARY_PAYROLL_CANDIDATE_PATH as path } from './candidateNavigation';

const id = (n: number) => 'a0000000-0000-4000-8000-' + String(n).padStart(12, '0');
const query = { verification: 'external', after: id(3) } as const;
const reference = '0F33-AF01-37FA';
const task = {
  caseId: id(4), workerLabel: '合成職員', periodStart: '2027-01-01', periodEndExclusive: '2027-02-01',
  reference, stage: 'review', progress: 'pending', kind: 'external',
} as const;
const inbox = { previousCaseId: id(4), nextCaseId: id(7), tasks: [
  task,
  { ...task, caseId: id(6), reference: '0F33-AF01-44FE', stage: 'issue', progress: 'waiting' },
  { ...task, caseId: id(7), reference: '0F33-AF01-8420', stage: 'finalize', progress: 'completed' },
] } as const;
const view: ExternalVerificationView = {
  stage: 'review', progress: 'pending', canReauthenticateWithPassword: true,
  workedSeconds: 36000, grossYen: 17800, sealVersion: 13,
};
const meta = {
  title: 'Attendance V2/算定元別の検証担当',
  component: VerificationInboxScreen,
  args: { inbox, query },
} satisfies Meta<typeof VerificationInboxScreen>;
export default meta;
type Story = StoryObj<typeof meta>;

export const AssignedSteps: Story = {
  name: '同じ名前・期間の担当を照合番号と手続きで区別する',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/根拠の独立確認（対応待ち）/)).toBeVisible();
    await expect(canvas.getByText(/検証結果の発行（前の手続きの完了待ち）/)).toBeVisible();
    await expect(canvas.getByText(/検証結果の確定（担当分は完了）/)).toBeVisible();
    await expect(canvas.queryByText(/円|パスワード/)).toBeNull();
    await userEvent.tab();
    const link = canvas.getByRole('link', { name: '担当の詳細へ ' + reference + ' 根拠の独立確認' });
    await expect(link).toHaveFocus();
    await expect(link).toHaveAttribute('href', path + '/' + task.caseId + '?verification=external&after=' + id(3));
  },
};

export const ChangedAssignment: Story = {
  name: '担当変更後は元の算定元を保ち、該当なしの範囲からも先へ進める',
  args: { query: { ...query, unavailable: '1' }, inbox: { ...inbox, tasks: [] } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/担当手続きを開けませんでした/)).toBeVisible();
    await expect(canvas.getByRole('status')).toHaveTextContent('この範囲で表示できる担当手続きはありません');
    await expect(canvas.getByRole('link', { name: '次の候補へ' }))
      .toHaveAttribute('href', path + '?verification=external&after=' + id(7));
    await expect(canvas.getByRole('link', { name: '前の候補へ' }))
      .toHaveAttribute('href', path + '?verification=external&before=' + id(4));
    await expect(canvas.queryByText(task.workerLabel)).toBeNull();
  },
};

const lost = fn(async () => { throw new Error('synthetic lost response'); });
export const InterruptedReview: Story = {
  name: '独立確認の応答を失ったときは手続きを再送しない',
  render: () => <ExternalPayrollVerification reference={reference} view={view} submitAction={lost}/>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/勤怠締め版 13/)).toBeVisible();
    await expect(canvas.getByText(/17,800 円/)).toBeVisible();
    await userEvent.type(canvas.getByLabelText(/現在のパスワード/), 'synthetic');
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: '独立確認を記録' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    const message = await canvas.findByText(/操作結果を確認できません/);
    await waitFor(() => expect(message.closest('[role=alert]')).toHaveFocus());
    await expect(canvas.queryByText(/17,800 円/)).toBeNull();
    await expect(canvas.queryByLabelText(/現在のパスワード/)).toBeNull();
    await expect(canvas.queryByRole('button', { name: '独立確認を記録' })).toBeNull();
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: '状況を読み直す' })).toHaveFocus();
    await expect(lost).toHaveBeenCalledTimes(1);
  },
};

export const WaitingForRelease: Story = {
  name: '発行担当の承認待ちでは金額と送信操作を出さない',
  render: () => <ExternalPayrollVerification reference={reference} submitAction={lost}
    view={{ ...view, stage: 'issue', progress: 'waiting', canReauthenticateWithPassword: false, workedSeconds: null, grossYen: null }}/>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('status')).toHaveTextContent('前の手続きの完了待ち');
    await expect(canvas.queryByText(/円/)).toBeNull();
    await expect(canvas.queryByRole('button')).toBeNull();
    await expect(canvas.queryByLabelText(/パスワード/)).toBeNull();
  },
};

function Frame({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<{ doc: Document; cache: EmotionCache } | null>(null);
  return <>
    <iframe title="検証担当と独立確認" srcDoc="<!doctype html><html lang='ja'><body></body></html>"
      style={{ width: 320, height: 760, border: 0 }} onLoad={event => {
        const doc = event.currentTarget.contentDocument;
        if (doc) setTarget({ doc, cache: createCache({ key: 'verify', container: doc.head }) });
      }}/>
    {target && createPortal(<CacheProvider value={target.cache}><ThemeProvider theme={theme}>
      <CssBaseline/>{children}
    </ThemeProvider></CacheProvider>, target.doc.body)}
  </>;
}

export const TextSizes: Story = {
  name: '狭い画面と文字拡大でも担当と移動先が読める',
  render: args => <Frame>
    <VerificationLinks query={{ after: id(3) }}/>
    <VerificationInboxScreen {...args}/>
    <ExternalPayrollVerification reference={reference} view={view} submitAction={lost}/>
    {(['review', 'finalize', 'release', 'issue', 'retrieve'] as const).map(stage =>
      <PayrollVerification key={stage} reference={reference} submitAction={lost} view={{
        stage, progress: 'pending', kind: 'initial', canReauthenticateWithPassword: stage !== 'issue' && stage !== 'retrieve',
        sealVersion: 13, correction: null,
      }}/>)}
  </Frame>,
  play: async ({ canvasElement }) => {
    const frame = within(canvasElement).getByTitle('検証担当と独立確認') as HTMLIFrameElement;
    await waitFor(() => expect(within(frame.contentDocument!.body).getByRole('button', { name: '独立確認を記録' })).toBeVisible());
    const doc = frame.contentDocument!;
    const canvas = within(doc.body);
    const links = [...canvas.getAllByRole('link'), ...canvas.getAllByRole('button')];
    for (const width of [320, 360, 390, 768, 1024, 1280]) {
      frame.style.width = width + 'px';
      for (const size of ['16px', '32px']) {
        doc.documentElement.style.fontSize = size;
        await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(width);
        for (const link of links) {
          await expect(link.scrollWidth, link.textContent ?? '').toBeLessThanOrEqual(link.clientWidth);
          await expect(link.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
          await expect(link.getBoundingClientRect().right).toBeLessThanOrEqual(width);
        }
      }
    }
    frame.style.width = '320px';
    doc.documentElement.style.fontSize = '16px';
  },
};
