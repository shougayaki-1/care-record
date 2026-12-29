import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { RecordFormBody } from '@/components/ui';
import { RecordMetaForm } from './RecordMetaForm';

const meta = {
  title: 'Record/RecordMetaForm',
  component: RecordMetaForm,
  parameters: { layout: 'fullscreen' },
  args: {
    actualServiceTypeId: '', serviceTypes: [], unresolvedHelperNames: [], staffNamesById: new Map(), selectableStaffs: [],
    actualStaffs: [], staffRoles: [], startDateTime: '2026-10-02T09:00',
    endDateTime: '2026-10-02T10:00', serviceTime: '1', travelTime: '0.5',
    travelExpenses: {}, applyDefaultTravelCosts: false, errors: {}, aiFilledFields: new Set<string>(),
    disabled: false, onServiceTypeChange: fn(), onStaffChange: fn(), onConfirmStaff: fn(), onActualStaffsChange: fn(),
    onStartChange: fn(), onEndChange: fn(), onServiceTimeChange: fn(),
    onTravelTimeChange: fn(), onTravelExpenseChange: fn(),
  },
} satisfies Meta<typeof RecordMetaForm>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ServiceDates: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText('開始日時', { exact: true })).toHaveValue('2026-10-02T09:00');
    await expect(canvas.getByLabelText('終了日時', { exact: true })).toHaveValue('2026-10-02T10:00');
  },
};

export const InvalidServiceDateRange: Story = {
  args: { endDateTime: '2026-10-02T09:00', errors: { endDateTime: '終了日時は開始日時より後にしてください' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const end = canvas.getByLabelText('終了日時', { exact: true });
    await expect(end).toHaveAttribute('aria-invalid', 'true');
    await expect(end).toHaveAccessibleDescription('終了日時は開始日時より後にしてください');
  },
};

export const ScreenWidths: Story = {
  render: (args) => <div data-testid="form-width"><RecordMetaForm {...args} /></div>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const container = canvas.getByTestId('form-width');
    for (const width of [240, 320, 375, 1280]) {
      container.style.width = `${width}px`;
      await expect(container.scrollWidth).toBeLessThanOrEqual(width);
      const bounds = container.getBoundingClientRect();
      for (const name of ['開始日時', '終了日時']) {
        const input = canvas.getByLabelText(name, { exact: true }) as HTMLInputElement;
        const label = input.labels![0];
        for (const element of [input, label]) {
          const rect = element.getBoundingClientRect();
          await expect(rect.left).toBeGreaterThanOrEqual(bounds.left);
          await expect(rect.right).toBeLessThanOrEqual(bounds.right);
        }
      }
    }
  },
};


const sameNameStaffs = [
  { id: 'staff-1', name: '同名スタッフ', defaultTravelCostYen: 125 },
  { id: 'staff-2', name: '同名スタッフ', defaultTravelCostYen: 275 },
  { id: 'staff-3', name: '別の担当者', defaultTravelCostYen: null },
];

export const StaffIdentity: Story = {
  args: {
    selectableStaffs: sameNameStaffs,
    staffNamesById: new Map(sameNameStaffs.map(({ id, name }) => [id, name])),
    unresolvedHelperNames: ['旧記録の氏名'],
    onStaffChange: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('未確認の氏名（職員ID未確定）：旧記録の氏名')).toBeVisible();
    await userEvent.click(canvas.getByRole('combobox', { name: '担当スタッフ' }));
    const list = within(document.body);
    await expect(await list.findByRole('option', { name: '同名スタッフ（職員ID: staff-1）' })).toBeVisible();
    await expect(list.getByRole('option', { name: '別の担当者' })).toBeVisible();
    await userEvent.click(list.getByRole('option', { name: '同名スタッフ（職員ID: staff-2）' }));
    await expect(args.onStaffChange).toHaveBeenCalledTimes(1);
    await expect(args.onStaffChange).toHaveBeenCalledWith(['staff-2']);
  },
};

export const StaffIdentityKeyboard: Story = {
  args: { ...StaffIdentity.args, onStaffChange: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const staffField = canvas.getByRole('combobox', { name: '担当スタッフ' });
    const list = within(document.body);
    await userEvent.tab();
    await userEvent.tab();
    await expect(staffField).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    const second = await list.findByRole('option', { name: '同名スタッフ（職員ID: staff-2）' });
    await expect(second).toHaveAttribute('aria-selected', 'false');
    await expect(list.queryByRole('checkbox')).not.toBeInTheDocument();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    await expect(staffField).toHaveAttribute('aria-activedescendant', second.id);
    await userEvent.keyboard('{Enter}');
    await expect(args.onStaffChange).toHaveBeenCalledTimes(1);
    await expect(args.onStaffChange).toHaveBeenCalledWith(['staff-2']);
  },
};

const visuallySameStaffs = [
  { id: 'staff-1', name: '佐藤 花子', defaultTravelCostYen: null },
  { id: 'staff-2', name: '佐藤  花子', defaultTravelCostYen: null },
];

export const StaffIdentityWithCollapsedWhitespace: Story = {
  args: {
    selectableStaffs: visuallySameStaffs,
    staffNamesById: new Map(visuallySameStaffs.map(({ id, name }) => [id, name])),
    onStaffChange: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const list = within(document.body);
    const staffField = canvas.getByRole('combobox', { name: '担当スタッフ' });
    await userEvent.click(staffField);
    await expect(await list.findByRole('option', { name: '佐藤 花子（職員ID: staff-1）' })).toBeVisible();
    await expect(list.getByRole('option', { name: '佐藤 花子（職員ID: staff-2）' })).toBeVisible();
    await userEvent.type(staffField, '佐藤  花子');
    await expect(list.queryByRole('option', { name: '佐藤 花子（職員ID: staff-1）' })).not.toBeInTheDocument();
    await userEvent.click(list.getByRole('option', { name: '佐藤 花子（職員ID: staff-2）' }));
    await expect(args.onStaffChange).toHaveBeenCalledTimes(1);
    await expect(args.onStaffChange).toHaveBeenCalledWith(['staff-2']);
  },
};

export const StaffConfirmationRequired: Story = {
  args: {
    ...StaffIdentity.args,
    actualStaffs: [{ staff_id: 'staff-2', staff_role_id: null }],
    errors: { helpers: '未確認の氏名を確認し、選択した担当スタッフで確定してください' },
    onConfirmStaff: fn(),
  },
  render: args => <RecordFormBody invalidSubmission={1}><RecordMetaForm {...args} /></RecordFormBody>,
  play: async ({ canvasElement, args, userEvent }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/未確認の氏名（職員ID未確定）/)).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: '選択した担当スタッフで確定' })).toHaveFocus();
    await expect(args.onConfirmStaff).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    await expect(args.onConfirmStaff).toHaveBeenCalledTimes(1);
  },
};

const longStaffs = ['staff-1', 'staff-2'].map(id => ({
  id, name: '合成担当スタッフとても長い氏名', defaultTravelCostYen: null,
}));

export const EnlargedStaffSelection: Story = {
  render: args => (
    <div data-testid="staff-width">
      {[0, 1, 2].map(count => (
        <RecordMetaForm key={count} {...args}
          selectableStaffs={longStaffs}
          staffNamesById={new Map(longStaffs.map(({ id, name }) => [id, name]))}
          actualStaffs={longStaffs.slice(0, count).map(({ id }) => ({ staff_id: id, staff_role_id: null }))}
          errors={count ? {} : { helpers: '担当スタッフを選択してください' }}
        />
      ))}
    </div>
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const container = canvas.getByTestId('staff-width');
    const root = document.documentElement;
    const initial = root.style.fontSize;
    const fields = canvas.getAllByRole('combobox', { name: '担当スタッフ' }) as HTMLInputElement[];
    await expect(fields[0]).toHaveAccessibleDescription('担当スタッフを選択してください');
    try {
      for (const size of ['100%', '150%', '200%']) {
        root.style.fontSize = size;
        for (const width of [320, 360, 390, 1280]) {
          container.style.width = `${width}px`;
          for (const [count, field] of fields.entries()) {
            const label = field.labels![0].getBoundingClientRect();
            const chips = field.closest('.MuiAutocomplete-root')!.querySelectorAll('.MuiChip-label');
            await expect(chips).toHaveLength(count);
            for (const chip of chips) {
              await expect(chip.getBoundingClientRect().top).toBeGreaterThanOrEqual(label.bottom);
              await expect(chip.scrollWidth).toBeLessThanOrEqual(chip.clientWidth);
            }
          }
        }
      }
      await userEvent.click(fields[1]);
      await userEvent.keyboard('合成');
      await expect(fields[1]).toHaveValue('合成');
      await userEvent.keyboard('{Escape}{Control>}a{/Control}{Backspace}{Backspace}');
      await expect(args.onStaffChange).toHaveBeenCalledWith([]);
    } finally {
      root.style.fontSize = initial;
      container.style.width = '';
    }
  },
};
