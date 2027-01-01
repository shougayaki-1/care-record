import type { ReactNode } from 'react';
import { Stack, Typography } from '@/components/ui/mui';
import { AppTextField, MonthField, SelectField } from '@/components/ui';
import type { ClientData, StaffData } from '@/features/shifts/types';
import type { ShiftManageTab } from '@/features/shifts/manageTypes';

type Props = {
    activeTab: ShiftManageTab; selectedStaffId: string; selectedClientId: string;
    staffs: StaffData[]; clients: ClientData[];
    onStaffChange: (id: string) => void; onClientChange: (id: string) => void;
    month: string; onMonthChange: (month: string) => void;
    search: string; onSearch: (value: string) => void;
    fixedStaff?: StaffData;
    children?: ReactNode;
};
export function ShiftManageFilters({ activeTab, selectedStaffId, selectedClientId, staffs, clients, onStaffChange, onClientChange,
    month, onMonthChange, search, onSearch, fixedStaff, children }: Props) {
    const byStaff = activeTab === 'byStaff';
    const field = { minWidth: 0, width: { xs: '100%', sm: '14rem' }, maxWidth: '100%' };
    return <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" mb={1.5} spacing={1}>
        {(byStaff || activeTab === 'byClient') && <>
            <MonthField label="表示月" size="small" value={month} sx={field}
                onChange={event => { if (/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(event.target.value)) onMonthChange(event.target.value); }} />
            {byStaff && fixedStaff
                ? <Typography sx={{ overflowWrap: 'anywhere' }}>対象職員　{fixedStaff.name}</Typography>
                : <SelectField size="small" label={byStaff ? 'スタッフを選択' : '利用者を選択'}
                    value={byStaff ? selectedStaffId : selectedClientId} onChange={byStaff ? onStaffChange : onClientChange}
                    options={[{ value: 'all', label: '全員を表示' }, ...(byStaff ? staffs : clients).map(s => ({ value: s.id, label: s.name }))]}
                    sx={field} />}
            <AppTextField label="利用者・職員で検索" value={search} type="search" size="small"
                onChange={event => onSearch(event.target.value)} sx={field} />
        </>}
        {children}
    </Stack>;
}
