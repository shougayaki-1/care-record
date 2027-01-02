-- Compare the recipient's current four preference fields and save through the
-- existing Web-only setter in the same transaction. Existing setters take the
-- organization SHARE and recipient membership SHARE locks in this order;
-- use the same organization lock and stronger membership lock to serialize
-- even the first save (no subscription row yet). Nothing is dispatched.
CREATE FUNCTION public.apply_business_alert_candidate(
  p_organization_id uuid, p_expected jsonb,
  p_enabled boolean, p_frequency text, p_pending_reports boolean, p_unassigned_shifts boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid := auth.uid(); v_current jsonb;
BEGIN
  IF v_actor IS NULL OR auth.role() IS DISTINCT FROM 'authenticated'
    OR NOT private.is_session_active() OR NOT private.is_org_member(p_organization_id) THEN
    RAISE EXCEPTION 'permission_denied' USING ERRCODE='42501';
  END IF;
  IF p_expected IS NULL OR jsonb_typeof(p_expected) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_preferences' USING ERRCODE='22023';
  END IF;
  PERFORM pg_catalog.set_config('lock_timeout','5s',true);
  PERFORM 1 FROM public.organizations WHERE id=p_organization_id AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'permission_denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.organization_members WHERE organization_id=p_organization_id AND user_id=v_actor FOR UPDATE;
  IF NOT FOUND OR NOT private.is_session_active() OR NOT private.is_org_member(p_organization_id) THEN
    RAISE EXCEPTION 'permission_denied' USING ERRCODE='42501';
  END IF;
  v_current := public.get_mcp_business_alert_preferences(p_organization_id);
  IF p_expected IS DISTINCT FROM v_current THEN
    RAISE EXCEPTION 'alert_candidate_changed' USING ERRCODE='22023';
  END IF;
  -- Original setter rechecks live session, recipient permission, valid types,
  -- and writes the existing preference and audit atomically.
  PERFORM public.set_mcp_business_alert_preferences(p_organization_id,p_enabled,p_frequency,p_pending_reports,p_unassigned_shifts);
END $$;
REVOKE ALL ON FUNCTION public.apply_business_alert_candidate(uuid,jsonb,boolean,text,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role,mcp_import;
GRANT EXECUTE ON FUNCTION public.apply_business_alert_candidate(uuid,jsonb,boolean,text,boolean,boolean) TO authenticated;
NOTIFY pgrst, 'reload schema';
