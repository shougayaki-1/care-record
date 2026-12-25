-- Keep the 350 validator contract, privileges, and behavior unchanged.
-- Type the two empty arrays explicitly for strict PL/pgSQL lint.
create or replace function private.attendance_v2_holiday_adjustments_valid(p_days jsonb,p_adjustments jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare row jsonb; orig jsonb; repl jsonb; used_dates text[]:='{}'::text[]; used_evidence text[]:='{}'::text[];
begin
  if jsonb_typeof(p_adjustments) is distinct from 'array' or octet_length(p_adjustments::text)>100000 then return false; end if;
  if jsonb_array_length(p_adjustments)>183 then return false; end if;
  for row in select x.v from jsonb_array_elements(p_adjustments) x(v) loop
    if jsonb_typeof(row) is distinct from 'object' then return false; end if;
    if not(row ?& array['kind','originalDay','replacementDay','evidenceRef'])
      or (select count(*) from jsonb_object_keys(row))<>4
      or jsonb_typeof(row->'kind') is distinct from 'string' or row->>'kind' not in ('predesignated_substitute','retroactive_rest')
      or jsonb_typeof(row->'originalDay') is distinct from 'string'
      or jsonb_typeof(row->'replacementDay') is distinct from 'string'
      or row->>'originalDay'=row->>'replacementDay'
      or jsonb_typeof(row->'evidenceRef') is distinct from 'string' or length(row->>'evidenceRef') not between 1 and 120
      or btrim(row->>'evidenceRef')<>row->>'evidenceRef' or row->>'evidenceRef'~'[[:cntrl:]]'
      or row->>'originalDay'=any(used_dates) or row->>'replacementDay'=any(used_dates)
      or row->>'evidenceRef'=any(used_evidence) then return false; end if;
    select x.v into orig from jsonb_array_elements(p_days) x(v) where x.v->>'day'=row->>'originalDay';
    select x.v into repl from jsonb_array_elements(p_days) x(v) where x.v->>'day'=row->>'replacementDay';
    if orig is null or repl is null then return false; end if;
    if row->>'kind'='predesignated_substitute' and
      (orig->'statutoryHoliday' is distinct from 'true'::jsonb or repl->'statutoryHoliday' is distinct from 'false'::jsonb
      or repl->'scheduledHoliday' is distinct from 'false'::jsonb) then return false; end if;
    if row->>'kind'='retroactive_rest' and (orig->'statutoryHoliday' is distinct from 'true'::jsonb
      or row->>'replacementDay'<=row->>'originalDay') then return false; end if;
    used_dates:=used_dates||array[row->>'originalDay',row->>'replacementDay'];
    used_evidence:=used_evidence||(row->>'evidenceRef');
  end loop;
  return true;
end $$;
