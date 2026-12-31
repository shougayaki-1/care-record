-- #510 / Q35–39: explicit payroll account permissions; no existing V2
-- data consumer, legacy permission, role mutation or feature gate is changed.
-- Account administrators without ownership may not administer these grants.
CREATE TABLE private.attendance_payroll_account_permissions (
  membership_id uuid PRIMARY KEY REFERENCES public.organization_members(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  access_level text NOT NULL CHECK (access_level IN ('read', 'manage')),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE private.attendance_payroll_account_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.attendance_payroll_account_permissions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON private.attendance_payroll_account_permissions FROM PUBLIC, anon, authenticated, service_role, mcp_import;

-- Normal organization membership + live authenticated Web session. In
-- particular, neither OAuth clients nor the profile's system-admin flag
-- confer these organizational permissions.
CREATE FUNCTION private.attendance_payroll_account_actor(p_org uuid)
RETURNS public.organization_members
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor public.organization_members;
BEGIN
  IF auth.uid() IS NULL OR auth.jwt()->>'client_id' IS NOT NULL
     OR private.is_session_active_at_write() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'payroll_permission_denied' USING ERRCODE='42501';
  END IF;
  SELECT m.* INTO actor
  FROM public.organization_members m
  JOIN public.profiles p ON p.id=m.user_id AND p.deleted_at IS NULL
  JOIN auth.users u ON u.id=m.user_id AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
  WHERE m.organization_id=p_org AND m.user_id=auth.uid()
  FOR SHARE OF m,p,u;
  IF NOT FOUND OR private.is_session_active_at_write() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'payroll_permission_denied' USING ERRCODE='42501';
  END IF;
  RETURN actor;
END;
$$;
REVOKE ALL ON FUNCTION private.attendance_payroll_account_actor(uuid) FROM PUBLIC, anon, authenticated, service_role, mcp_import;

-- This is a permission setting/readback contract only. Existing V2
-- authorization, access to payroll data and processing remain unchanged.
CREATE FUNCTION public.read_attendance_payroll_account_permission(p_org uuid)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor public.organization_members; result text;
BEGIN
  actor:=private.attendance_payroll_account_actor(p_org);
  IF actor.role='owner' THEN RETURN 'manage'; END IF;
  SELECT a.access_level INTO result
  FROM private.attendance_payroll_account_permissions a
  WHERE (a.membership_id,a.organization_id,a.user_id)=(actor.id,actor.organization_id,actor.user_id);
  RETURN coalesce(result,'none');
END;
$$;
REVOKE ALL ON FUNCTION public.read_attendance_payroll_account_permission(uuid) FROM PUBLIC, anon, authenticated, service_role, mcp_import;
GRANT EXECUTE ON FUNCTION public.read_attendance_payroll_account_permission(uuid) TO authenticated;

-- Return permission metadata, never payroll values or auth contact details.
CREATE FUNCTION public.list_attendance_payroll_account_permissions(p_org uuid)
RETURNS TABLE (membership_id uuid,user_id uuid, access_level text, is_owner boolean, is_available boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor public.organization_members;
BEGIN
  actor:=private.attendance_payroll_account_actor(p_org);
  IF actor.role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'payroll_permission_denied' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  SELECT m.id,m.user_id,
    CASE WHEN m.role='owner' THEN 'manage' ELSE coalesce(a.access_level,'none') END,
    m.role='owner',
    (p.id IS NOT NULL AND u.id IS NOT NULL AND u.deleted_at IS NULL AND
      (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()))
  FROM public.organization_members m
  LEFT JOIN public.profiles p ON (p.id=m.user_id AND p.deleted_at IS NULL)
  LEFT JOIN auth.users u ON u.id=m.user_id
  LEFT JOIN private.attendance_payroll_account_permissions a
    ON (a.membership_id,a.organization_id,a.user_id)=(m.id,m.organization_id,m.user_id)
  WHERE m.organization_id=p_org AND m.user_id IS NOT NULL
  ORDER BY m.role DESC,m.id;
END;
$$;
REVOKE ALL ON FUNCTION public.list_attendance_payroll_account_permissions(uuid) FROM PUBLIC, anon, authenticated, service_role, mcp_import;
GRANT EXECUTE ON FUNCTION public.list_attendance_payroll_account_permissions(uuid) TO authenticated;

-- Compare the displayed value after membership locks. No silent overwrite
-- from a stale editor; unchanged permission is an idempotent no-op.
CREATE FUNCTION public.set_attendance_payroll_account_permission(
  p_org uuid,p_membership uuid,p_expected text,p_next text
)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor public.organization_members; target public.organization_members; previous text;
BEGIN
  actor:=private.attendance_payroll_account_actor(p_org);
  IF actor.role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'payroll_permission_denied' USING ERRCODE='42501';
  END IF;
  IF p_expected IS NULL OR p_next IS NULL OR p_expected NOT IN ('none','read','manage')
      OR p_next NOT IN ('none','read','manage') THEN
    RAISE EXCEPTION 'payroll_permission_invalid' USING ERRCODE='22023';
  END IF;
  SELECT m.* INTO target FROM public.organization_members m
    WHERE m.organization_id=p_org AND m.id=p_membership AND m.role='member' AND m.user_id IS NOT NULL
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'payroll_permission_denied' USING ERRCODE='42501'; END IF;
  IF p_next<>'none' THEN
    PERFORM 1 FROM public.profiles p JOIN auth.users u ON u.id=p.id
      WHERE p.id=target.user_id AND p.deleted_at IS NULL AND u.deleted_at IS NULL
        AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
      FOR SHARE OF p,u;
    IF NOT FOUND THEN RAISE EXCEPTION 'payroll_permission_denied' USING ERRCODE='42501'; END IF;
  END IF;
  -- Serialize against session revocation as well as membership changes.
  PERFORM 1 FROM public.user_session_activity a
    WHERE a.user_id=actor.user_id AND a.auth_session_id=auth.jwt()->>'session_id'
    FOR SHARE;
  IF NOT FOUND OR private.is_session_active_at_write() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'payroll_permission_denied' USING ERRCODE='42501';
  END IF;
  SELECT a.access_level INTO previous FROM private.attendance_payroll_account_permissions a
    WHERE (a.membership_id,a.organization_id,a.user_id)=(target.id,p_org,target.user_id);
  previous:=coalesce(previous,'none');
  IF p_expected IS DISTINCT FROM previous THEN
    RAISE EXCEPTION 'payroll_permission_changed' USING ERRCODE='40001';
  END IF;
  IF previous=p_next THEN RETURN previous; END IF;
  IF p_next='none' THEN
    DELETE FROM private.attendance_payroll_account_permissions WHERE membership_id=target.id;
  ELSE
    INSERT INTO private.attendance_payroll_account_permissions(membership_id,organization_id,user_id,access_level)
      VALUES(target.id,p_org,target.user_id,p_next)
      ON CONFLICT(membership_id) DO UPDATE SET access_level=excluded.access_level,
        organization_id=excluded.organization_id,user_id=excluded.user_id,updated_at=clock_timestamp();
  END IF;
  INSERT INTO public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,details)
    VALUES(p_org,actor.user_id,'attendance.payroll.permission_change','organization_member',target.id::text,
      auth.jwt()->>'session_id',jsonb_build_object('before',previous,'after',p_next,'memberUserId',target.user_id));
  RETURN p_next;
END;
$$;
REVOKE ALL ON FUNCTION public.set_attendance_payroll_account_permission(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated, service_role, mcp_import;
GRANT EXECUTE ON FUNCTION public.set_attendance_payroll_account_permission(uuid,uuid,text,text) TO authenticated;

-- Do not let a former grant silently reappear if a membership's identity or
-- owner status changes. Legacy role assignment and ownership are unchanged.
CREATE FUNCTION private.clear_attendance_payroll_account_permission()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF (old.organization_id,old.user_id,old.role) IS DISTINCT FROM (new.organization_id,new.user_id,new.role) THEN
    DELETE FROM private.attendance_payroll_account_permissions WHERE membership_id=old.id;
  END IF;
  RETURN new;
END;
$$;
REVOKE ALL ON FUNCTION private.clear_attendance_payroll_account_permission() FROM PUBLIC, anon, authenticated, service_role, mcp_import;
CREATE TRIGGER clear_attendance_payroll_account_permission
  AFTER UPDATE OF organization_id,user_id,role ON public.organization_members
  FOR EACH ROW EXECUTE FUNCTION private.clear_attendance_payroll_account_permission();
