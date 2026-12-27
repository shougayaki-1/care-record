// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecordFormBody } from '@/components/ui';
import { RecordMetaForm } from './RecordMetaForm';

afterEach(cleanup);

describe('RecordMetaForm unit suffixes', () => {
  it('renders time and travel costs through end InputAdornments without changing numeric input constraints', () => {
    render(<RecordMetaForm
      actualServiceTypeId="" serviceTypes={[]} unresolvedHelperNames={[]} staffNamesById={new Map([['staff-1', 'テスト担当']])}
      selectableStaffs={[{ id: 'staff-1', name: 'テスト担当', defaultTravelCostYen: 500 }]}
      actualStaffs={[{ staff_id: 'staff-1', staff_role_id: null }]} staffRoles={[]}
      startDateTime="2026-10-02T09:00" endDateTime="2026-10-02T10:00"
      serviceTime="1" travelTime="0.5" travelExpenses={{ 'staff-1': { method: 'car', amountYen: '500' } }}
      applyDefaultTravelCosts={true} errors={{}} aiFilledFields={new Set()} disabled={false}
      onServiceTypeChange={vi.fn()} onStaffChange={vi.fn()} onConfirmStaff={vi.fn()} onActualStaffsChange={vi.fn()}
      onStartChange={vi.fn()} onEndChange={vi.fn()} onServiceTimeChange={vi.fn()}
      onTravelTimeChange={vi.fn()} onTravelExpenseChange={vi.fn()}
    />);
    const fields = [
      { name: 'サービス提供', unit: '時間', step: '0.5', mode: 'decimal' },
      { name: '移動', unit: '時間', step: '0.5', mode: 'decimal' },
      { name: '精算額', unit: '円', step: '1', mode: 'numeric' },
    ];
    for (const { name, unit, step, mode } of fields) {
      const input = screen.getByRole('spinbutton', { name });
      expect(input.getAttribute('step')).toBe(step);
      expect(input.getAttribute('inputmode')).toBe(mode);
      const adornment = input.parentElement?.querySelector('.MuiInputAdornment-positionEnd');
      expect(adornment?.textContent).toBe(unit);
      expect(getComputedStyle(adornment!).whiteSpace).toBe('nowrap');
      expect(getComputedStyle(adornment!).flexShrink).toBe('0');
    }
  });
});

describe('RecordMetaForm service dates', () => {
  it('associates distinct labels and preserves values, change handlers and disabled state', () => {
    const onStartChange = vi.fn();
    const onEndChange = vi.fn();
    const props = {
      actualServiceTypeId: '', serviceTypes: [], unresolvedHelperNames: [], staffNamesById: new Map(), selectableStaffs: [],
      actualStaffs: [], staffRoles: [], startDateTime: '2026-10-02T09:00',
      endDateTime: '2026-10-02T10:00', serviceTime: '1', travelTime: '0.5',
      travelExpenses: {}, applyDefaultTravelCosts: false, errors: {}, aiFilledFields: new Set<string>(),
      disabled: false, onServiceTypeChange: vi.fn(), onStaffChange: vi.fn(), onConfirmStaff: vi.fn(),
      onActualStaffsChange: vi.fn(), onStartChange, onEndChange,
      onServiceTimeChange: vi.fn(), onTravelTimeChange: vi.fn(), onTravelExpenseChange: vi.fn(),
    };
    const { rerender } = render(<RecordMetaForm {...props} />);
    const start = screen.getByLabelText('開始日時', { exact: true }) as HTMLInputElement;
    const end = screen.getByLabelText('終了日時', { exact: true }) as HTMLInputElement;
    expect(start.type).toBe('datetime-local');
    expect(end.type).toBe('datetime-local');
    expect(start.labels?.[0].textContent).toBe('開始日時');
    expect(end.labels?.[0].textContent).toBe('終了日時');
    expect(start.value).toBe(props.startDateTime);
    expect(end.value).toBe(props.endDateTime);
    fireEvent.change(start, { target: { value: '2026-10-02T08:30' } });
    fireEvent.change(end, { target: { value: '2026-10-02T10:30' } });
    expect(onStartChange).toHaveBeenCalledExactlyOnceWith('2026-10-02T08:30');
    expect(onEndChange).toHaveBeenCalledExactlyOnceWith('2026-10-02T10:30');
    rerender(<RecordMetaForm {...props} disabled />);
    expect(start.disabled).toBe(true);
    expect(end.disabled).toBe(true);
    expect(start.value).toBe(props.startDateTime);
    expect(end.value).toBe(props.endDateTime);
  });
});

describe('RecordMetaForm staff identity', () => {
  it.each([
    { kind: 'exact same name', firstName: '同名', secondName: '同名', visibleName: '同名' },
    { kind: 'visually same name', firstName: '佐藤 花子', secondName: '佐藤  花子', visibleName: '佐藤 花子' },
  ])('distinguishes staff with a $kind and passes the exact ID in a single selection', ({ firstName, secondName, visibleName }) => {
    const onStaffChange = vi.fn();
    const onConfirmStaff = vi.fn();
    const staffs = [
      { id: 'staff-1', name: firstName, defaultTravelCostYen: null },
      { id: 'staff-2', name: secondName, defaultTravelCostYen: null },
      { id: 'staff-3', name: '別の担当者', defaultTravelCostYen: null },
    ];
    const form = <RecordMetaForm
      actualServiceTypeId="" serviceTypes={[]}
      unresolvedHelperNames={['旧記録の氏名']}
      staffNamesById={new Map(staffs.map(({ id, name }) => [id, name]))}
      selectableStaffs={staffs} actualStaffs={[]} staffRoles={[]}
      startDateTime="2026-10-02T09:00" endDateTime="2026-10-02T10:00"
      serviceTime="1" travelTime="0.5" travelExpenses={{}}
      applyDefaultTravelCosts={false} errors={{}} aiFilledFields={new Set()} disabled={false}
      onServiceTypeChange={vi.fn()} onStaffChange={onStaffChange} onConfirmStaff={onConfirmStaff} onActualStaffsChange={vi.fn()}
      onStartChange={vi.fn()} onEndChange={vi.fn()} onServiceTimeChange={vi.fn()}
      onTravelTimeChange={vi.fn()} onTravelExpenseChange={vi.fn()}
    />;
    const { rerender } = render(form);
    expect(screen.getByText('未確認の氏名（職員ID未確定）：旧記録の氏名')).toBeTruthy();
    const field = screen.getByRole('combobox', { name: '担当スタッフ' });
    fireEvent.focus(field);
    fireEvent.mouseDown(field);
    expect(screen.getByRole('option', { name: `${visibleName}（職員ID: staff-1）` })).toBeTruthy();
    expect(screen.getByRole('option', { name: '別の担当者' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '旧記録の氏名' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    if (firstName !== secondName) {
      // Existing search still uses raw names; the additional ID suffix is visual only.
      fireEvent.change(field, { target: { value: secondName } });
      expect(screen.queryByRole('option', { name: `${visibleName}（職員ID: staff-1）` })).toBeNull();
    }
    fireEvent.click(screen.getByRole('option', { name: `${visibleName}（職員ID: staff-2）` }));
    expect(onStaffChange).toHaveBeenCalledExactlyOnceWith(['staff-2']);
    expect(onConfirmStaff).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '選択した担当スタッフで確定' })).toBeNull();
    const actualStaffs = [{ staff_id: 'staff-2', staff_role_id: null }];
    const invalidForm = (selected: typeof actualStaffs, attempt: number) => (
      <RecordFormBody invalidSubmission={attempt}>
        <RecordMetaForm {...form.props} actualStaffs={selected} errors={{ helpers: '担当スタッフを確認してください' }} />
      </RecordFormBody>
    );
    rerender(invalidForm([], 1));
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: '担当スタッフ' }));
    rerender(invalidForm(actualStaffs, 2));
    expect(document.activeElement).toBe(screen.getByText(/未確認の氏名（職員ID未確定）/));
    expect(onConfirmStaff).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '選択した担当スタッフで確定' }));
    expect(onConfirmStaff).toHaveBeenCalledTimes(1);
    expect(onStaffChange).toHaveBeenCalledTimes(1);
    rerender(<RecordMetaForm {...form.props} actualStaffs={actualStaffs} unresolvedHelperNames={[]} />);
    expect(screen.queryByRole('button', { name: '選択した担当スタッフで確定' })).toBeNull();
  });
});
