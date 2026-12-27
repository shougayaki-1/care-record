import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fireEvent, userEvent, within } from 'storybook/test';
import { OwnExternalWorkHistory, ExternalWorkOwnForm, ExternalWorkDateSelector, ExternalWorkReviewerForm, ExternalWorkReviewList } from './ExternalWorkPanels';

const date = '2026-06-30';
const path = '/app/attendance-v2/admin/external-work';
const meta = {
  title: 'Attendance V2/外部勤務の独立確認',
  component: ExternalWorkDateSelector,
  args: {
    date, path,
    children: <ExternalWorkReviewerForm workerLabel="合成担当" date={date} href={path + '?date=' + date} action={async () => 'unknown'}
      data={{ id: '57200000-0000-4000-8000-000000000001', kind: 'intervals', status: 'pending', reason: null,
        intervals: [{ startSecond: 79201, endSecond: 86400, contractOrder: 'earlier', scheduledStatus: 'unscheduled' }] }}/>,
  },
} satisfies Meta<typeof ExternalWorkDateSelector>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ChangeDayBeforeReview: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const active = { name: 'この申告を確認済みにする' };
    await userEvent.click(canvas.getByRole('checkbox', { name: /2026-06-30/ }));
    await expect(canvas.getByRole('button', active)).toBeEnabled();
    await fireEvent.change(canvas.getByLabelText(/勤務日（日本時間）/), { target: { value: '2026-06-29' } });
    await expect(canvas.queryByRole('button', active)).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: '2026-06-30 の操作に戻る' }));
    await userEvent.click(canvas.getByRole('button', active));
    await expect(await canvas.findByRole('link', { name: '現在の申告状況を確認する' })).toHaveAttribute('href', path + '?date=' + date);
    await expect(canvas.queryByText('使用者確認待ち')).toBeNull();
    await expect(canvas.queryByRole('button', active)).toBeNull();
  },
};

export const ConflictingIntervals: Story = {
  args: {
    children: <ExternalWorkReviewerForm workerLabel="合成担当" date={date} href={path + '?date=' + date} action={async () => 'returned'}
      data={{ id: '57200000-0000-4000-8000-000000000001', kind: 'intervals', status: 'pending', reason: null,
        intervals: [
          { startSecond: 32400, endSecond: 36001, contractOrder: 'earlier', scheduledStatus: 'unscheduled' },
          { startSecond: 36000, endSecond: 39600, contractOrder: 'unknown', scheduledStatus: 'scheduled' },
        ] }}/>,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('区間1は区間2と重複しています。')).toBeVisible();
    await expect(canvas.getByText('10:00〜10:00:01（区間1・2）')).toBeVisible();
    await expect(canvas.queryByRole('button', { name: /の開始に戻る/ })).toBeNull();
    await expect(canvas.getByRole('button', { name: 'この申告を確認済みにする' })).toBeDisabled();
    await expect(canvas.getByRole('button', { name: '訂正を依頼する' })).toBeEnabled();
  },
};

export const FilterReview: Story = {
  args: {
    children: <ExternalWorkReviewList rows={[
      { rowKey: 'first', group: 'ready', content: meta.args.children },
      { rowKey: 'second', group: 'incomplete', content: ConflictingIntervals.args?.children },
    ]}/>,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('combobox', { name: '読込時の申告状況で絞り込む' }));
    await userEvent.click(within(canvasElement.ownerDocument.body).getByRole('option', { name: '確認待ち（重複・不明あり）（1件）' }));
    await expect(canvas.getByRole('button', { name: 'この申告を確認済みにする' })).toBeDisabled();
    await expect(canvas.getByRole('button', { name: '訂正を依頼する' })).toBeEnabled();
  },
};

export const ReviewOwnChanges: Story = {
  name: '本人・訂正前後の区間を提出前に比較',
  args: {
    path: '/app/attendance-v2/me/external-work',
    children: <ExternalWorkOwnForm date={date} href={'/app/attendance-v2/me/external-work?date=' + date}
      current={{ id: '57200000-0000-4000-8000-000000000001', kind: 'intervals', status: 'confirmed', reason: null,
        intervals: [{ startSecond: 79201, endSecond: 86400, contractOrder: 'earlier', scheduledStatus: 'unscheduled' }] }}
      action={async () => 'unknown'}>{null}</ExternalWorkOwnForm>,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: '訂正版を作成する' }));
    await fireEvent.change(canvas.getByLabelText('区間1 開始'), { target: { value: '22:15:03' } });
    const changes = canvas.getByRole('region', { name: '訂正前後の違い' });
    await expect(changes).toHaveTextContent('訂正前だけにある区間（1件）22:00:01〜24:00');
    await expect(changes).toHaveTextContent('訂正後だけにある区間（1件）22:15:03〜24:00');
    await expect(canvas.getByRole('button', { name: '未確認の申告として提出する' })).toBeDisabled();
  },
};

export const ReadOwnChanges: Story = {
  name: '本人・前の確認済み版との違い',
  args: {
    path: '/app/attendance-v2/me/external-work',
    children: <OwnExternalWorkHistory
      previous={{ id: '57200000-0000-4000-8000-000000000001', kind: 'intervals', status: 'confirmed', reason: null,
        intervals: [{ startSecond: 79201, endSecond: 86400, contractOrder: 'earlier', scheduledStatus: 'unscheduled' }] }}
      current={{ id: '57200000-0000-4000-8000-000000000002', kind: 'intervals', status: 'pending', reason: null,
        intervals: [{ startSecond: 80103, endSecond: 86400, contractOrder: 'earlier', scheduledStatus: 'unscheduled' }] }}/>,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('現在の申告のみ：')).toBeVisible();
    await expect(canvas.getByText('前の確認済み版のみ：')).toBeVisible();
    await expect(canvas.getByText('使用者確認待ち')).toBeVisible();
  },
};

export const EditOverlaps: Story = {
  name: '重複時間帯から本人の入力欄へ',
  args: {
    children: <ExternalWorkOwnForm current={null} date={date} href="/app/attendance-v2/me/external-work" action={async () => 'submitted'}>
      {null}
    </ExternalWorkOwnForm>,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const ranges = [['09:00', '12:00'], ['10:00', '11:00'], ['10:30', '11:30']];
    for (const [index, [from, until]] of ranges.entries()) {
      if (index) await userEvent.click(canvas.getByRole('button', { name: '勤務区間を追加' }));
      await fireEvent.change(canvas.getByLabelText(`区間${index + 1} 開始`), { target: { value: from } });
      await fireEvent.change(canvas.getByLabelText(`区間${index + 1} 終了`), { target: { value: until } });
    }
    await expect(canvas.getByText(/未提出の入力は/)).toBeVisible();
    await expect(canvas.getByText('10:00〜10:30（区間1・2）')).toBeVisible();
    await expect(canvas.getByText('10:30〜11:00（区間1・2・3）')).toBeVisible();
    await expect(canvas.getByText('11:00〜11:30（区間1・3）')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: '区間2を削除' }));
    await userEvent.click(canvas.getByRole('button', { name: '区間2の開始に戻る' }));
    await expect(canvas.getByLabelText('区間2 開始')).toHaveFocus();
    await expect(canvas.getByLabelText('区間2 開始')).toHaveValue('10:30');
  },
};
