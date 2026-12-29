import { useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import createCache, { type EmotionCache } from '@emotion/cache';
import { CacheProvider } from '@emotion/react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { CssBaseline, ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import type { ActionResult } from '@/types/actionResult';
import { MonthCloseBatchPanel } from './MonthCloseBatchPanel';
import type { BatchReadback, BatchReceipt, MonthBatchView } from './monthCloseBatch';

const inboxHref = '/app/attendance-v2/admin/closing/inbox';
const view: MonthBatchView = {
  month: '2024-02',
  rows: Array.from({ length: 3 }, (_, i) => ({
    status: i === 1 ? 'incomplete' : 'ready',
    officeLabel: '合成事業所',
    workerLabel: '合成職員' + (i + 1),
    href: '/app/attendance-v2/admin/closing/approved-month/00000000-0000-4000-8000-00000000000' + i,
    expiresAt: '2099-03-01T09:30:00+09:00',
    confirmedWorkedSeconds: i === 1 ? null : i === 0 ? 3600 : 0,
    days: Array.from({ length: 29 }, (_, j) => ({
      day: '2024-02-' + String(j + 1).padStart(2, '0'),
      state: j > 0 || i === 2 ? 'confirmed-nonwork' : i === 1 ? 'unconfirmed' : 'work',
      confirmedWorkedSeconds: j > 0 || i === 2 ? 0 : i === 1 ? null : 3600,
    })),
  })),
};
const meta = {
  title: 'Attendance V2/初回月締めの事前検査',
  component: MonthCloseBatchPanel,
  args: { view, inboxHref, action: async (): Promise<BatchReceipt> => ({ rows: ['confirmed', 'excluded', 'changed'], inboxHref }) },
} satisfies Meta<typeof MonthCloseBatchPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const KeepSuccess: Story = {
  name: '未確認日を保留し、競合した票だけを対象外にする',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/確定対象2件、保留1件/)).toBeVisible();
    await expect(canvas.getByText(/未確認の日が1日あります/)).toBeVisible();
    await expect(canvas.getByText(/確認済み実働 0時間0分0秒/)).toBeVisible();
    const consent = canvas.getByRole('checkbox', { name: /確定対象2件をすべて確認/ });
    await expect(consent).not.toBeChecked();
    await userEvent.click(consent);
    await userEvent.type(canvas.getByLabelText(/現在のパスワード/), 'synthetic');
    await userEvent.click(canvas.getByRole('button', { name: '本人確認して2件を締める' }));
    await expect(await canvas.findByText(/今回の締めを確認できたのは1件です/)).toBeVisible();
    await expect(canvas.getByText(/確定から除外しました/)).toBeVisible();
    await expect(canvas.queryByLabelText(/現在のパスワード/)).toBeNull();
  },
};

export const InterruptedBatch: Story = {
  name: '応答を失った一括締めを再送せず、最新の確認票を照合する',
  args: {
    action: fn(async () => { throw new Error('synthetic lost response'); }),
    readbackAction: fn(async (): Promise<ActionResult<BatchReadback>> => ({
      ok: true, data: { rows: ['finalized', null, 'unchanged'], preflightHref: inboxHref + '/month?month=' + view.month, inboxHref },
    })),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('checkbox'));
    await userEvent.type(canvas.getByLabelText(/現在のパスワード/), 'synthetic');
    await userEvent.click(canvas.getByRole('button', { name: '本人確認して2件を締める' }));
    await expect(await canvas.findByText(/結果不明の票があります/)).toBeVisible();
    await expect(args.readbackAction).not.toHaveBeenCalled();
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: /締め状況を一括照合/ })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(await canvas.findByText(/照合時に締め済みと確認できたのは1件/)).toBeVisible();
    await expect(canvas.getByText(/今回の締めを確認できたのは0件/)).toBeVisible();
    await expect(canvas.getByRole('link', { name: '2024-02 の事前検査をやり直す' }))
      .toHaveAttribute('href', inboxHref + '/month?month=2024-02');
    await expect(canvas.queryByLabelText(/現在のパスワード/)).toBeNull();
    await expect(canvas.queryByText(/合成職員/)).toBeNull();
    await expect(args.action).toHaveBeenCalledTimes(1);
    await expect(args.readbackAction).toHaveBeenCalledTimes(1);
  },
};

function RecoveryFrame(args: ComponentProps<typeof MonthCloseBatchPanel>) {
  const [target, setTarget] = useState<{ document: Document; cache: EmotionCache } | null>(null);
  return <>
    <iframe title="本人確認中断後の再照合" srcDoc="<!doctype html><html lang='ja'><body></body></html>"
      style={{ width: 320, height: 640, border: 0 }}
      onLoad={event => {
        const document = event.currentTarget.contentDocument;
        if (document) setTarget({ document, cache: createCache({ key: 'month-recovery', container: document.head }) });
      }} />
    {target && createPortal(<CacheProvider value={target.cache}><ThemeProvider theme={theme}>
      <CssBaseline /><MonthCloseBatchPanel {...args} />
    </ThemeProvider></CacheProvider>, target.document.body)}
  </>;
}

export const RecoveryWidths: Story = {
  name: '本人確認中断からの復帰と文字拡大',
  render: args => <RecoveryFrame {...args} />,
  args: {
    action: async () => ({ rows: ['reauth-failed', 'excluded', 'not-sent'], inboxHref }),
    readbackAction: async () => ({
      ok: true, data: { rows: ['incomplete', null, 'changed'], preflightHref: inboxHref + '/month?month=' + view.month, inboxHref },
    }),
  },
  play: async ({ canvasElement }) => {
    const frame = within(canvasElement).getByTitle('本人確認中断後の再照合') as HTMLIFrameElement;
    await waitFor(() => expect(within(frame.contentDocument!.body).getByRole('button', { name: /2件を締める/ })).toBeVisible());
    const document = frame.contentDocument!;
    const canvas = within(document.body);
    const user = userEvent.setup({ document });
    await user.click(canvas.getByRole('checkbox'));
    await user.type(canvas.getByLabelText(/現在のパスワード/), 'synthetic');
    await user.click(canvas.getByRole('button', { name: '本人確認して2件を締める' }));
    await user.click(await canvas.findByRole('button', { name: /締め状況を一括照合/ }));
    await expect(await canvas.findByText(/未締め1件、保留1件、状態不明0件/)).toBeVisible();
    const actions = [...canvas.getAllByRole('button'), ...canvas.getAllByRole('link')];
    for (const width of [320, 360, 390, 768, 1024, 1280]) {
      frame.style.width = width + 'px';
      for (const size of ['16px', '32px']) {
        document.documentElement.style.fontSize = size;
        await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
        for (const button of actions) {
          await expect(button.scrollWidth, button.textContent ?? '').toBeLessThanOrEqual(button.clientWidth);
          await expect(button.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
          await expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(width);
        }
      }
    }
    frame.style.width = '320px';
    document.documentElement.style.fontSize = '16px';
  },
};
