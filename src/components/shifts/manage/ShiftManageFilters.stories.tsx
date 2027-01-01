import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { ShiftManageFilters } from './ShiftManageFilters';
const meta = { title: 'Shifts/Manage/Filters', component: ShiftManageFilters,
  args: { activeTab: 'byStaff', selectedStaffId: 'all', selectedClientId: 'all',
    month: '2027-01', onMonthChange: fn(), search: '', onSearch: fn(),
    staffs: [{ id: 'staff', name: 'スタッフ' }], clients: [{ id: 'client', name: '利用者' }], onStaffChange: fn(), onClientChange: fn() },
} satisfies Meta<typeof ShiftManageFilters>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Staff: Story = { play: async ({ canvasElement, args }) => {
  await userEvent.click(within(canvasElement).getByRole('combobox', { name: 'スタッフを選択' }));
  await userEvent.click(await within(document.body).findByRole('option', { name: 'スタッフ' }));
  await expect(args.onStaffChange).toHaveBeenCalledWith('staff');
} };
export const Client: Story = { args: { activeTab: 'byClient' }, play: async ({ canvasElement, args }) => {
  await userEvent.click(within(canvasElement).getByRole('combobox', { name: '利用者を選択' }));
  await userEvent.click(await within(document.body).findByRole('option', { name: '利用者' }));
  await expect(args.onClientChange).toHaveBeenCalledWith('client');
} };
export const Empty: Story = { args: { staffs: [] }, play: async ({ canvasElement }) => {
  await expect(within(canvasElement).getByRole('combobox')).toHaveTextContent('全員を表示');
} };
export const FixedStaff: Story = {
  args: { fixedStaff: { id: 'staff', name: '合成職員' }, selectedStaffId: 'staff' },
  render: args => <div style={{ width: 288 }}><ShiftManageFilters {...args} /></div>,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/対象職員.*合成職員/)).toBeVisible();
    await expect(canvas.queryByRole('combobox')).not.toBeInTheDocument();
    await userEvent.type(canvas.getByRole('searchbox', { name: '利用者・職員で検索' }), '山');
    await expect(args.onSearch).toHaveBeenLastCalledWith('山');
  },
};
