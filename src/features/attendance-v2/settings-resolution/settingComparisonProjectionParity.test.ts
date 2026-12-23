import { describe,expect,it } from 'vitest';
import { resolveAttendanceSetting,type AttendanceSettingRequest } from './resolveAttendanceSetting';

// Mirror the synthetic approved workplace timeline exercised through the real
// restricted Data API in supabase/tests/attendance_v2_scoped_setting_versions.test.sql.
// Currency/payroll is not inferred from these arbitrary synthetic integers.
const scope={ axis:'workplace',targetId:'synthetic-workplace' } as const;
const key='synthetic-setting';
const base={ key,scope,sourceId:'org',revisionId:'r1',layer:'organization',
  effective:{ from:'2026-01-01',until:null },local:{ kind:'set',value:0 },
} as const;
const compare=(onDate:string, prior:AttendanceSettingRequest<number>['groupPriorities'])=>resolveAttendanceSetting<number>({
  key,scope,onDate,versions:{ ruleVersion:'rule',contextVersion:'assign' },coverage:'authorized-complete',
  definition:{ axis:'workplace',allowedLayers:['organization','workplace','group','staff'],
    isValue:(value:unknown):value is number=>Number.isSafeInteger(value) },
  groupPriorities:prior,
  candidates:[
    base,
    { ...base,layer:'group',sourceId:'a',revisionId:'r2',effective:{ from:'2026-12-22',until:null },local:{ kind:'set',value:1300 } },
    { ...base,layer:'group',sourceId:'b',revisionId:'r3',effective:{ from:'2026-12-22',until:null },local:{ kind:'set',value:1500 } },
    { ...base,layer:'staff',sourceId:'worker',revisionId:'r4',effective:{ from:'2026-12-20',until:'2026-12-22' },local:{ kind:'set',value:98765 } },
    { ...base,layer:'staff',sourceId:'worker',revisionId:'r5',effective:{ from:'2026-12-22',until:null },local:{ kind:'inherit' } },
  ],
});
const ranks=[
  { sourceId:'a',standard:0,byItem:[{ key,rank:1 }] },
  { sourceId:'b',standard:1,byItem:[{ key,rank:0 }] },
];

describe('comparison projection parity fixture',()=>{
  it.each([['2026-12-19',0,'organization'],['2026-12-21',98765,'staff'],['2026-12-22',1500,'group']] as const)
  ('selects the same explicit value/effective layer as the pgTAP public projection at %s',(date,value,layer)=>{
    const result=compare(date,ranks);
    expect(result).toMatchObject({ status:'comparison-only',value,origins:[{ layer }] });
  });
  it('a missing group selection is held when candidates differ',()=>{
    expect(compare('2026-12-22',[])).toEqual({ status:'unresolved',reason:'group-priority' });
  });
});
