-- #281. A staff member may keep an account for published pay after leaving.
-- Check the author's current employment in this office for returns, resubmission
-- and receipt lookup. The work date and the subject's employment are separate:
-- active authors can still correct earlier work within their existing scope.
create or replace function private.attendance_internal_author(p_org uuid,p_staff uuid,p_author uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(auth.uid()=p_author and private.attendance_active_member(p_org,p_author) and (
   private.get_member_internal_work_scope(p_org,p_author,'create')='all'
   or (private.get_member_internal_work_scope(p_org,p_author,'create')='assigned'
      and private.get_actor_staff_id(p_org,p_author)=p_staff)),false)
$$;
revoke all on function private.attendance_internal_author(uuid,uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
