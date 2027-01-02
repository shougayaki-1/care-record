-- Explicit, ordinary authenticated Web save of a non-dangerous account role
-- candidate. The MCP connection cannot call this function or obtain role data.
-- Reuse the existing organization lock and official role replacement checks.
CREATE FUNCTION public.apply_account_role_candidate(
  p_organization_id uuid, p_target_user_id uuid, p_membership_id uuid,
  p_expected_role_ids uuid[], p_role_ids uuid[]
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid := auth.uid(); v_current uuid[];
BEGIN
  IF v_actor IS NULL OR auth.role() IS DISTINCT FROM 'authenticated'
    OR NOT private.is_session_active()
    OR NOT private.has_management_permission(p_organization_id,v_actor,'accounts') THEN
    RAISE EXCEPTION 'permission_denied' USING ERRCODE='42501';
  END IF;
  IF p_target_user_id IS NULL OR p_target_user_id=v_actor OR p_membership_id IS NULL
    OR p_expected_role_ids IS NULL OR p_role_ids IS NULL
    OR cardinality(p_expected_role_ids)>100 OR cardinality(p_role_ids)>100
    OR cardinality(p_expected_role_ids)<>(SELECT count(DISTINCT id) FROM unnest(p_expected_role_ids) id)
    OR cardinality(p_role_ids)<>(SELECT count(DISTINCT id) FROM unnest(p_role_ids) id) THEN
    RAISE EXCEPTION 'invalid_role_candidate' USING ERRCODE='22023';
  END IF;
  PERFORM pg_catalog.set_config('lock_timeout','5s',true);
  PERFORM 1 FROM public.organizations WHERE id=p_organization_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT private.is_session_active()
    OR NOT private.has_management_permission(p_organization_id,v_actor,'accounts') THEN
    RAISE EXCEPTION 'permission_denied' USING ERRCODE='42501';
  END IF;
  -- A new membership after rejoining must be selected again. Owners and self
  -- remain outside candidate adoption even if ordinary Web management permits it.
  IF NOT EXISTS(SELECT 1 FROM public.organization_members
    WHERE organization_id=p_organization_id AND user_id=p_target_user_id
      AND id=p_membership_id AND role='member') THEN
    RAISE EXCEPTION 'role_candidate_changed' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(array_agg(role_id ORDER BY role_id),ARRAY[]::uuid[]) INTO v_current
  FROM public.organization_member_roles
  WHERE organization_id=p_organization_id AND user_id=p_target_user_id;
  IF v_current IS DISTINCT FROM ARRAY(SELECT id FROM unnest(p_expected_role_ids) id ORDER BY id) THEN
    RAISE EXCEPTION 'role_candidate_changed' USING ERRCODE='22023';
  END IF;
  IF EXISTS(
    SELECT 1 FROM unnest(p_role_ids || p_expected_role_ids) candidate(id)
    LEFT JOIN public.organization_roles r ON r.id=candidate.id AND r.organization_id=p_organization_id
    WHERE r.id IS NULL OR private.role_permissions_dangerous(r.permissions)
  ) THEN
    RAISE EXCEPTION 'invalid_role_candidate' USING ERRCODE='22023';
  END IF;
  -- Original routine rechecks the actor, target, role validity and last manager.
  PERFORM public.account_replace_member_roles(p_organization_id,p_target_user_id,p_role_ids);
  -- The existing roles_update event must commit with the candidate save.
  -- The ordinary Web setter retains its existing audit path.
  INSERT INTO public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome,details)
    VALUES(p_organization_id,v_actor,auth.jwt()->>'session_id','account.roles_update','account',p_target_user_id::text,'success',
      jsonb_build_object('roleIds',p_role_ids));
END $$;
REVOKE ALL ON FUNCTION public.apply_account_role_candidate(uuid,uuid,uuid,uuid[],uuid[]) FROM PUBLIC,anon,authenticated,service_role,mcp_import;
GRANT EXECUTE ON FUNCTION public.apply_account_role_candidate(uuid,uuid,uuid,uuid[],uuid[]) TO authenticated;
NOTIFY pgrst, 'reload schema';
