import { expect, it } from 'vitest';
import { staffRelatedQuery, staffReturnHref } from './staffLocation';

const id = '80000000-0000-4000-8000-000000000001';
it('builds only the fixed staff detail and its explicit month from an authorized matching origin', () => {
  const params = staffRelatedQuery(id, '2027-01');
  params.set('returnTo', 'https://example.invalid');
  expect(staffReturnHref(params, id)).toBe(`/app/staff?staff=${id}&pane=basic&month=2027-01`);
  expect(staffReturnHref(params, '80000000-0000-4000-8000-000000000002')).toBeNull();
  expect(staffReturnHref(params, undefined)).toBeNull();
  params.append('originMonth', '2027-02');
  expect(staffReturnHref(params, id)).toBeNull();
  expect(staffReturnHref(staffRelatedQuery(id, '2027-13'), id)).toBeNull();
  expect(staffReturnHref(staffRelatedQuery('bad', '2027-01'), 'bad')).toBeNull();
  expect(staffReturnHref(new URLSearchParams({staff:id,month:'2027-01'}), id)).toBeNull();
});
