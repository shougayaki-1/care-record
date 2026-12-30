-- #301. Attach an optional, separately authorized multi-rate packet to a
-- single approved comparison. Reuse the existing exact resolver and the
-- release/withdrawal checks. Packet contents never go to the browser.
create table private.attendance_v2_gross_line_basis(
 ticket uuid primary key references private.attendance_v2_pay_visibility,
 disclosure_id uuid not null unique, basis_id uuid not null unique,
 close_revision uuid not null, rate_revision uuid not null, master_revision uuid not null,
 master_number integer not null check(master_number>0), period_start date not null, period_end date not null,
 master jsonb not null, packet jsonb not null, components uuid[] not null,
 recorded_at timestamptz not null default clock_timestamp(),
 check(isfinite(period_start) and isfinite(period_end) and period_end>period_start and period_end-period_start<=31),
 check(array_ndims(components)=1 and array_lower(components,1)=1 and cardinality(components)=6 and array_position(components,null) is null),
 check(jsonb_typeof(master)='object' and jsonb_typeof(packet)='object' and octet_length(master::text)<=262144
       and octet_length(packet::text)<=524288)
);
alter table private.attendance_v2_gross_line_basis enable row level security;
alter table private.attendance_v2_gross_line_basis force row level security;
revoke all on private.attendance_v2_gross_line_basis from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_gross_line_basis before update or delete or truncate on private.attendance_v2_gross_line_basis
 for each statement execute function private.attendance_v2_privilege_immutable();

-- Component order is base, qualification, visits, time, nights, travel.
-- Only indices in this user's release, never raw keys or other rates, are
-- returned. A different total or an unresolved rule blocks the whole release.
create function private.attendance_v2_gross_line_choices(t uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_gross_line_basis%rowtype; s private.attendance_v2_gross_lines_sources%rowtype;
 resolved jsonb; entry jsonb; idx integer; item integer; amount bigint; amounts bigint[]; expected bigint[];
 quantities bigint[]:=array[0,0,0,0,0,0]::bigint[]; seen uuid[]:=array[]::uuid[]; n int; day date;
 units text[]:=array['month','fixed','visit','hour','shift','fixed'];
 picked jsonb:='[]'::jsonb; labels jsonb; match_count int; positions jsonb; ref uuid; seq integer;
 discarded int:=0; wages bigint:=0::bigint; expenses bigint:=0::bigint;
begin
 select * into strict b from private.attendance_v2_gross_line_basis where ticket=t;
 select src.* into strict s from private.attendance_v2_gross_lines_sources src
 join private.attendance_v2_workflow_cases c using(source_version)
 join private.attendance_v2_pay_visibility e using(ticket)
 where (c.ticket,c.purpose,src.close_revision,src.rate_revision,e.disclosure_id)=(t,'gross_lines',b.close_revision,b.rate_revision,b.disclosure_id)
  and b.recorded_at<=clock_timestamp();
 if (select count(distinct id) from unnest(b.components) id)<>6 or jsonb_array_length(b.master->'items')<>6 then return null;end if;
 resolved:=private.attendance_v2_resolve_multirate(b.packet,b.master,b.period_start,b.period_end);
 if resolved->>'status' is distinct from 'candidate' or resolved->>'formalPayroll' is distinct from 'false' then return null;end if;
 expected:=array[1,1,cardinality(s.visits),s.overtime_seconds,cardinality(s.nights),1];
 amounts:=array[0,0,0,0,0,0]::bigint[];
 for entry in select l from jsonb_array_elements(resolved->'lines') l loop
   item:=array_position(b.components,(entry->>'itemId')::uuid);
   if item is null or entry->>'unit' is distinct from units[item] or
     (entry->>'sourceKind'='supplied') is distinct from (item in(2,6)) then return null;end if;
   if not (entry->>'selected')::boolean then
     if item<>4 or entry->>'decision' not in ('duty-priority','high-rate') then return null;end if;
     discarded:=discarded+1;continue;
   end if;
   if entry#>>'{exactYen,denominator}' is distinct from '1' then return null;end if;
   amount:=(entry#>>'{exactYen,numerator}')::bigint;
   amounts[item]:=amounts[item]+amount;
   if entry->>'kind'='expense' then expenses:=expenses+amount;else wages:=wages+amount;end if;
   n:=coalesce((entry->>'quantity')::int,1);
   quantities[item]:=quantities[item]+n;
   day:=(entry->>'date')::date;seq:=null;
   if item in (3,5) then
     ref:=(entry->>'sourceRef')::uuid;
     select occurrence into seq from private.attendance_v2_gross_sources where ticket=t and fact_id=ref and work_date=day
        and category=case when item=3 then 'visit' else 'night' end;
     if ref=any(seen) or seq is null or n<>1 then return null;end if;
     seen:=array_append(seen,ref);
   end if;
   if item in(1,3,4,5) and (entry->>'rateYen')::numeric is distinct from
     (case item when 1 then s.base_yen when 3 then s.visit_rate when 4 then s.hour_rate when 5 then s.night_rate end)::numeric
     then return null;end if;
   select ordinal::int into strict idx from jsonb_array_elements(b.packet->'facts') with ordinality q(f,ordinal)
     where f->'id'=entry->'factId';

   select count(*)::int into match_count from jsonb_array_elements(b.packet->'rules') v
    where v->'itemId'=entry->'itemId' and v->'unit'=entry->'unit' and (v->>'effectiveFrom')::date<=day and day<(v->>'effectiveUntil')::date
      and (b.packet->'facts'->(idx-1)->'conditions') @> (v->'conditions');
   select coalesce(jsonb_agg(ordinal order by ordinal),'[]'::jsonb) into positions
    from jsonb_array_elements(b.packet->'rules') with ordinality r(rule,ordinal)
    where exists(select from jsonb_array_elements(entry->'rules') matched
      where (matched->'ruleRef',matched->'ruleVersion')=(rule->'id',rule->'version'));
   select coalesce(jsonb_agg(distinct k order by k),'[]'::jsonb) into labels
    from jsonb_array_elements(b.packet->'rules') with ordinality r(rule,ordinal)
     cross join lateral jsonb_object_keys(rule->'conditions') k
    where positions @> jsonb_build_array(ordinal);
   if item not in (2,6) and jsonb_array_length(positions)=0 then return null;end if;
   picked:=picked||jsonb_build_object('item',item,'sourceNo',idx,'no',seq,'day',day,'supplied',entry->>'sourceKind'='supplied',
      'seconds',case when item=4 then n end,'yen',amount,'priority',case when item not in (2,6) then entry->'ratePriority' end,
      'layer',case when item not in (2,6) then entry->'rateLayer' end,
      'candidates',match_count,'rules',positions,'conditions',labels);
 end loop;
 if quantities is distinct from expected or amounts is distinct from array[s.base_yen,s.qualification_yen,
    cardinality(s.visits)*s.visit_rate,(s.overtime_seconds::numeric*s.hour_rate/3600)::bigint,
    cardinality(s.nights)*s.night_rate,s.travel_yen]
  or (resolved#>>'{exactGross,numerator}',resolved#>>'{exactGross,denominator}',resolved#>>'{exactExpenses,numerator}',
     resolved#>>'{exactExpenses,denominator}') is distinct from (wages::text,'1'::text,expenses::text,'1'::text)
   then return null;end if;
 return jsonb_build_object('master',b.master_number,'mode',resolved->'overlapMode','rounding',resolved->'roundingMode',
   'wages',wages,'expenses',expenses,'discarded',discarded,'entries',picked);
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;

create function private.attendance_v2_bind_gross_choices()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare result jsonb;
begin
 if not exists(select from private.attendance_v2_gross_line_basis where ticket=new.ticket) then return new;end if;
 if not exists(select from private.attendance_v2_gross_line_basis b join private.attendance_v2_workflow_cases c using(ticket)
    where b.ticket=new.ticket and b.disclosure_id=new.disclosure_id and c.purpose='gross_lines') then raise check_violation;end if;
 result:=private.attendance_v2_gross_line_choices(new.ticket);
 if result is null then raise check_violation;end if;
 new.evidence:=new.evidence||jsonb_build_object('selection',result);
 return new;
end$$;
create trigger bind_gross_choices before insert on private.attendance_v2_workflow_evidence
 for each row execute function private.attendance_v2_bind_gross_choices();
revoke all on function private.attendance_v2_gross_line_choices(uuid),private.attendance_v2_bind_gross_choices()
 from public,anon,authenticated,service_role,mcp_import;
