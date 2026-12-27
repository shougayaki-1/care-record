import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fireEvent, userEvent, within } from 'storybook/test';
import { AppButton } from '@/components/ui';
import { RevisionQueue } from './RevisionQueue';
import { ResealPreparation } from './MonthRevisionForms';

const meta = {
  title: 'Attendance V2/締め解除と締め直しの担当一覧',
  component: RevisionQueue,
  args: {
    selected: '2025-04', latest: '2025-06',
    items: [
      { operation: 'reopen', card: <AppButton href="#synthetic">締めの解除を確認</AppButton> },
      { operation: 'reclose', card: <ResealPreparation href="#synthetic" prepare={async () => ({ status: 'unknown' })} /> },
    ],
    children: <AppButton href="#synthetic">続きの担当案件を確認</AppButton>,
  },
} satisfies Meta<typeof RevisionQueue>;
export default meta;

export const UnknownResult: StoryObj<typeof meta> = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const month = canvas.getByLabelText(/対象月（日本時間）/);
    await userEvent.click(canvas.getByRole('button', { name: '締め直しの確認票を準備' }));
    await expect(await canvas.findByText(/再送せず一覧/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: '締め解除（1件）' }));
    await expect(canvas.getByText(/再送せず一覧/)).not.toBeVisible();
    fireEvent.change(month, { target: { value: '2025-03' } });
    await expect(canvas.getByText('締めの解除を確認')).not.toBeVisible();
    await expect(canvas.getByText('続きの担当案件を確認')).not.toBeVisible();
    fireEvent.change(month, { target: { value: '2025-04' } });
    await userEvent.click(canvas.getByRole('button', { name: '締め直し（1件）' }));
    await expect(canvas.getByText(/再送せず一覧/)).toBeVisible();
    await expect(canvas.queryByRole('button', { name: '締め直しの確認票を準備' })).toBeNull();
  },
};
