import type { ShiftManageTab } from './manageTypes';

type Params = Pick<URLSearchParams, 'getAll'>;
const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;

function single(params: Params, key: string) {
    const values = params.getAll(key);
    return values.length === 1 ? values[0] : undefined;
}

export function shiftMonth(params: Params, key: 'month' | 'calendarMonth') {
    const value = single(params, key);
    return value && monthPattern.test(value) ? value : undefined;
}

export function shiftTab(params: Params) {
    const tab = single(params, 'shiftTab');
    if (tab === 'patterns' || tab === 'byStaff' || tab === 'byClient' || tab === 'fullCalendar') return tab;
}

// The pattern generation target and the displayed calendar month are independent.
// Never forward arbitrary query parameters, identifiers or a caller-supplied URL.
function shiftQuery(tab: ShiftManageTab, month?: string, calendarMonth?: string) {
    const query = new URLSearchParams({ shiftTab: tab });
    if (month && monthPattern.test(month)) query.set('month', month);
    if (calendarMonth && monthPattern.test(calendarMonth)) query.set('calendarMonth', calendarMonth);
    return query;
}

export function shiftContext(tab: ShiftManageTab, month: string, calendarDate?: Date) {
    const calendarMonth = calendarDate && `${calendarDate.getFullYear()}-${String(calendarDate.getMonth() + 1).padStart(2, '0')}`;
    return shiftQuery(tab, month, calendarMonth);
}

export function shiftRulesPath(tab: ShiftManageTab, month: string, calendarDate?: Date) {
    return `/app/settings?tab=rules&${shiftContext(tab, month, calendarDate)}`;
}

export function shiftReturnQuery(params: Params) {
    const tab = shiftTab(params);
    return tab && shiftQuery(tab, shiftMonth(params, 'month'), shiftMonth(params, 'calendarMonth')).toString();
}
