import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { OfficeIntakePrepare } from './OfficeIntakePrepare';

const meta = {
  title: 'Attendance V2/初期設定の事業所受付',
  component: OfficeIntakePrepare,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof OfficeIntakePrepare>;
export default meta;
type Story = StoryObj<typeof meta>;

export const StartIndependentOfficeReview: Story = {
  args: {
    view: { employerLabel: '合成雇用主', officeLabel: '合成事業所', subjectLabel: '合成担当者',
      validUntil: '2027-02-01', deadlineAt: '2027-01-01T00:00:00Z' },
    prepareAction: async () => 'prepared',
  },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('heading', { name: '事業所の初期設定の確認を始める' })).toBeVisible();
    await expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '表示された案件の確認を開始' }));
    await expect(await screen.findByRole('status')).toHaveTextContent('別の人による確認が必要');
    await expect(screen.queryByRole('button')).not.toBeInTheDocument();
  },
};
