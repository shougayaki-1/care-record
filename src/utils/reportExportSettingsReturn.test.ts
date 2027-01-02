import { afterEach, describe, expect, it, vi } from 'vitest';
import { completeReportExportSettingsReturn, rememberReportExportSettingsReturn, reportExportSettingsToken } from './reportExportSettingsReturn';
import { invalidateWorkspaceSession } from './workspaceSessionBoundary';
import type { ReportListFilters } from './reportListData';

const scope={userId:'actor',organizationId:'office'};
const filters:ReportListFilters={organizationId:'office',filterClientId:'00000000-0000-4000-8000-000000000001',
  filterShiftId:'00000000-0000-4000-8000-000000000002',filterStatus:'all',onlyPending:true,startDate:'2026-12-01',
  endDate:'2026-12-31',order:'asc',orderBy:'client_name'};
const begin=()=>rememberReportExportSettingsReturn(scope,filters,false)!;
afterEach(()=>{invalidateWorkspaceSession();vi.useRealTimers();});

describe('report export settings return',()=>{
  it('emits only the same fixed, allowlisted display filters once and never carries selection, record or return URL',()=>{
    const input={...filters,selected:['private-record'],returnTo:'https://example.test'};
    const token=rememberReportExportSettingsReturn(scope,input,false)!;
    const href=completeReportExportSettingsReturn(scope,token)!;
    const url=new URL(href,'https://example.test');
    expect(url.pathname).toBe('/app/reports');
    expect(Object.fromEntries(url.searchParams)).toEqual({clientId:filters.filterClientId,shiftId:filters.filterShiftId,
      recordStatus:'all',status:'unapproved',from:'2026-12-01',to:'2026-12-31',order:'asc',orderBy:'client_name',view:'export',exportScope:'restored'});
    expect(completeReportExportSettingsReturn(scope,token)).toBeNull();
  });
  it.each([{...scope,userId:'other'},{...scope,organizationId:'other'},{...scope,userId:null}])('rejects a different actor or office: %j',actor=>{
    const token=begin();
    expect(completeReportExportSettingsReturn(actor,token)).toBeNull();
    expect(completeReportExportSettingsReturn(scope,token)).toBeNull();
  });
  it('rejects an expired, superseded or invalidated document receipt',()=>{
    vi.useFakeTimers();
    const expired=begin();
    vi.advanceTimersByTime(30*60*1000);
    expect(completeReportExportSettingsReturn(scope,expired)).toBeNull();
    const old=begin(); const current=begin();
    expect(completeReportExportSettingsReturn(scope,old)).toBeNull();
    invalidateWorkspaceSession();
    expect(completeReportExportSettingsReturn(scope,current)).toBeNull();
  });
  it('never silently turns a broken shift filter or wrong office into an all-record receipt',()=>{
    expect(rememberReportExportSettingsReturn(scope,{...filters,filterShiftId:'bad'},false)).toBeNull();
    expect(rememberReportExportSettingsReturn(scope,{...filters,organizationId:'other'},false)).toBeNull();
  });
  it('preserves actual date filters when the JST month changes during settings',()=>{
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T14:59:00Z'));
    const first=rememberReportExportSettingsReturn(scope,filters,true)!;
    expect(new URL(completeReportExportSettingsReturn(scope,first)!,'https://example.test').searchParams.get('period')).toBe('current_month');
    const token=rememberReportExportSettingsReturn(scope,filters,true)!;
    vi.advanceTimersByTime(3*60*1000);
    const params=new URL(completeReportExportSettingsReturn(scope,token)!,'https://example.test').searchParams;
    expect(params.get('period')).toBeNull();
    expect(params.get('from')).toBe('2026-12-01');
    expect(params.get('to')).toBe('2026-12-31');
  });
  it('distinguishes legacy token-less, malformed or duplicate token query params',()=>{
    const token=begin();
    expect(reportExportSettingsToken(new URLSearchParams())).toBeNull();
    expect(reportExportSettingsToken(new URLSearchParams({exportReturn:token}))).toBe(token);
    expect(reportExportSettingsToken(new URLSearchParams('exportReturn='))).toBe('invalid');
    expect(reportExportSettingsToken(new URLSearchParams('exportReturn=https://example.test'))).toBe('invalid');
    expect(reportExportSettingsToken(new URLSearchParams('exportReturn='+token+'&exportReturn='+token))).toBe('invalid');
  });
});
