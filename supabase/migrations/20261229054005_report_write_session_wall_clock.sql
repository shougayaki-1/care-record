-- #155: use wall-clock session validity at the narrow protected write boundaries.
-- Keep the shared STABLE RLS helper unchanged. A VOLATILE command obtains a
-- fresh READ COMMITTED snapshot after a lock wait; the clock is sampled once.
CREATE FUNCTION private.is_session_active_at_write()
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS at)
  SELECT EXISTS (
    SELECT 1 FROM public.user_session_activity usa CROSS JOIN instant
    WHERE usa.user_id=auth.uid() AND usa.auth_session_id=(auth.jwt()->>'session_id')
      AND usa.revoked_at IS NULL AND usa.last_activity >= instant.at-interval '24 hours'
      AND usa.absolute_expires_at > instant.at
  );
$$;
REVOKE ALL ON FUNCTION private.is_session_active_at_write() FROM PUBLIC, anon, authenticated, service_role, mcp_import;

CREATE OR REPLACE FUNCTION "public"."save_report_atomic"("p_organization_id" "uuid", "p_report_id" "uuid", "p_client_id" "uuid", "p_shift_id" "uuid", "p_segment_id" "uuid", "p_start_at" timestamp with time zone, "p_end_at" timestamp with time zone, "p_status" "text", "p_values" "jsonb", "p_session_id" "text" DEFAULT NULL::"text", "p_actual_service_type_id" "uuid" DEFAULT NULL::"uuid", "p_actual_staffs" "jsonb" DEFAULT '[]'::"jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  actor uuid := auth.uid();
  target uuid := p_report_id;
  previous_status text;
  existing_helper uuid;
  existing_shift_id uuid;
  existing_segment_id uuid;
  effective_shift_id uuid := p_shift_id;
  effective_segment_id uuid := p_segment_id;
  segment_shift_id uuid;
  actor_staff_id uuid;
  create_scope text;
  edit_scope text;
  approve_scope text;
  required_scope text;
  normalized_actual_staffs jsonb := COALESCE(p_actual_staffs, '[]'::jsonb);
  actual_staff_count int;
  distinct_actual_staff_count int;
BEGIN
  IF actor IS NULL OR private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF private.can_save_report_target(p_organization_id,p_client_id,target,CASE WHEN target IS NULL THEN 'create' WHEN p_status IN ('approved','remanded') THEN 'approve' ELSE 'edit' END) IS DISTINCT FROM true THEN RAISE EXCEPTION 'access_denied'; END IF;
  IF p_end_at <= p_start_at THEN RAISE EXCEPTION 'invalid_period'; END IF;
  IF p_status NOT IN ('draft', 'pending', 'approved', 'remanded') THEN RAISE EXCEPTION 'invalid_status'; END IF;
  IF octet_length(p_values::text) > 1000000 THEN RAISE EXCEPTION 'values_too_large'; END IF;
  IF jsonb_typeof(normalized_actual_staffs) <> 'array' THEN RAISE EXCEPTION 'invalid_actual_staffs'; END IF;

  SELECT jsonb_array_length(normalized_actual_staffs) INTO actual_staff_count;
  IF actual_staff_count > 50 THEN RAISE EXCEPTION 'too_many_actual_staffs'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.organization_members om
     WHERE om.organization_id = p_organization_id
       AND om.user_id = actor
  ) THEN RAISE EXCEPTION 'access_denied'; END IF;

  SELECT private.get_member_record_action_scope(p_organization_id, actor, 'create') INTO create_scope;
  SELECT private.get_member_record_action_scope(p_organization_id, actor, 'edit') INTO edit_scope;
  SELECT private.get_member_record_action_scope(p_organization_id, actor, 'approve') INTO approve_scope;

  IF NOT EXISTS (SELECT 1 FROM public.clients c WHERE c.id = p_client_id AND c.organization_id = p_organization_id AND c.deleted_at IS NULL)
    THEN RAISE EXCEPTION 'client_not_found'; END IF;

  IF p_actual_service_type_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.service_types st
     WHERE st.id = p_actual_service_type_id
       AND st.organization_id = p_organization_id
       AND st.deleted_at IS NULL
  ) THEN RAISE EXCEPTION 'invalid_actual_service_type'; END IF;

  IF EXISTS (
    SELECT 1
      FROM jsonb_array_elements(normalized_actual_staffs) item
     WHERE jsonb_typeof(item) <> 'object'
        OR COALESCE(item->>'staff_id', '') = ''
  ) THEN RAISE EXCEPTION 'invalid_actual_staffs'; END IF;

  WITH actual_staff_rows AS (
    SELECT
      (item->>'staff_id')::uuid AS staff_id,
      NULLIF(item->>'staff_role_id', '')::uuid AS staff_role_id
    FROM jsonb_array_elements(normalized_actual_staffs) item
  )
  SELECT count(*), count(DISTINCT staff_id)
    INTO actual_staff_count, distinct_actual_staff_count
    FROM actual_staff_rows;

  IF EXISTS (
    WITH actual_staff_rows AS (
      SELECT (item->>'staff_id')::uuid AS staff_id
      FROM jsonb_array_elements(normalized_actual_staffs) item
    )
    SELECT 1
      FROM actual_staff_rows ast
      LEFT JOIN public.staffs s
        ON s.id = ast.staff_id
       AND s.organization_id = p_organization_id
       AND s.deleted_at IS NULL
     WHERE s.id IS NULL
  ) THEN RAISE EXCEPTION 'invalid_actual_staff'; END IF;

  IF EXISTS (
    WITH actual_staff_rows AS (
      SELECT NULLIF(item->>'staff_role_id', '')::uuid AS staff_role_id
      FROM jsonb_array_elements(normalized_actual_staffs) item
    )
    SELECT 1
      FROM actual_staff_rows ast
      LEFT JOIN public.staff_roles sr
        ON sr.id = ast.staff_role_id
       AND sr.organization_id = p_organization_id
       AND sr.deleted_at IS NULL
     WHERE ast.staff_role_id IS NOT NULL
       AND sr.id IS NULL
  ) THEN RAISE EXCEPTION 'invalid_actual_staff_role'; END IF;

  IF actual_staff_count <> distinct_actual_staff_count THEN RAISE EXCEPTION 'duplicate_actual_staff'; END IF;

  SELECT st.id INTO actor_staff_id
    FROM public.staffs st
   WHERE st.organization_id = p_organization_id
     AND st.user_id = actor
     AND st.deleted_at IS NULL
   ORDER BY st.sort_order NULLS LAST, st.name
   LIMIT 1;

  IF p_shift_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.shifts s
     WHERE s.id = p_shift_id
       AND s.organization_id = p_organization_id
       AND s.client_id = p_client_id
       AND s.deleted_at IS NULL
  ) THEN RAISE EXCEPTION 'shift_not_found'; END IF;

  IF p_segment_id IS NOT NULL THEN
    SELECT ss.shift_id INTO segment_shift_id
      FROM public.shift_segments ss
      JOIN public.shifts s ON s.id = ss.shift_id
     WHERE ss.id = p_segment_id
       AND s.organization_id = p_organization_id
       AND s.client_id = p_client_id
       AND s.deleted_at IS NULL;
    IF segment_shift_id IS NULL THEN RAISE EXCEPTION 'segment_not_found'; END IF;
    IF p_shift_id IS NOT NULL AND p_shift_id <> segment_shift_id THEN RAISE EXCEPTION 'segment_shift_mismatch'; END IF;
    effective_shift_id := COALESCE(effective_shift_id, segment_shift_id);
  END IF;

  PERFORM set_config('care_record.skip_version', 'on', true);
  IF target IS NULL THEN
    IF p_status IN ('approved', 'remanded') THEN RAISE EXCEPTION 'invalid_initial_status'; END IF;
    required_scope := create_scope;
    IF required_scope = 'none' THEN RAISE EXCEPTION 'access_denied'; END IF;

    IF required_scope = 'assigned'
       AND NOT EXISTS (
         SELECT 1 FROM public.assignments a
          WHERE a.client_id = p_client_id
            AND (a.helper_id = actor OR (actor_staff_id IS NOT NULL AND a.staff_id = actor_staff_id))
       )
       AND NOT (
         actor_staff_id IS NOT NULL
         AND (
           EXISTS (
             SELECT 1 FROM public.shifts s
             JOIN public.shift_staffs ss ON ss.shift_id = s.id
              WHERE s.client_id = p_client_id
                AND s.organization_id = p_organization_id
                AND s.deleted_at IS NULL
                AND s.status <> 'cancelled'
                AND ss.staff_id = actor_staff_id
           )
           OR EXISTS (
             SELECT 1 FROM public.shifts s
             JOIN public.shift_segments seg ON seg.shift_id = s.id
             JOIN public.shift_segment_staffs sss ON sss.segment_id = seg.id
              WHERE s.client_id = p_client_id
                AND s.organization_id = p_organization_id
                AND s.deleted_at IS NULL
                AND s.status <> 'cancelled'
                AND sss.staff_id = actor_staff_id
           )
         )
       )
    THEN RAISE EXCEPTION 'access_denied'; END IF;

    IF effective_shift_id IS NULL AND actor_staff_id IS NOT NULL THEN
      SELECT s.id INTO effective_shift_id
        FROM public.shifts s
       WHERE s.organization_id = p_organization_id
         AND s.client_id = p_client_id
         AND s.status <> 'cancelled'
         AND s.deleted_at IS NULL
         AND s.start_at < p_end_at
         AND s.end_at > p_start_at
         AND (
           EXISTS (
             SELECT 1 FROM public.shift_staffs ss
              WHERE ss.shift_id = s.id AND ss.staff_id = actor_staff_id
           )
           OR EXISTS (
             SELECT 1 FROM public.shift_segments seg
             JOIN public.shift_segment_staffs sss ON sss.segment_id = seg.id
              WHERE seg.shift_id = s.id AND sss.staff_id = actor_staff_id
           )
         )
       ORDER BY
         abs(extract(epoch FROM (s.start_at - p_start_at))) + abs(extract(epoch FROM (s.end_at - p_end_at))),
         s.start_at
       LIMIT 1;
    END IF;

    IF effective_shift_id IS NULL THEN
      WITH candidates AS (
        SELECT s.id
          FROM public.shifts s
         WHERE s.organization_id = p_organization_id
           AND s.client_id = p_client_id
           AND s.status <> 'cancelled'
           AND s.deleted_at IS NULL
           AND s.start_at < p_end_at
           AND s.end_at > p_start_at
      )
      -- ▼ 修正箇所：min(id) → min(id::text)::uuid
      SELECT CASE WHEN count(*) = 1 THEN min(id::text)::uuid ELSE NULL END
        INTO effective_shift_id
        FROM candidates;
    END IF;

    IF private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'authentication_required'; END IF;
    IF private.can_save_report_target(p_organization_id,p_client_id,NULL,'create') IS DISTINCT FROM true THEN RAISE EXCEPTION 'access_denied'; END IF;
    INSERT INTO public.reports(client_id, helper_id, start_at, end_at, status, shift_id, segment_id, actual_service_type_id, updated_at)
    VALUES (p_client_id, actor, p_start_at, p_end_at, p_status, effective_shift_id, effective_segment_id, p_actual_service_type_id, now()) RETURNING id INTO target;
    INSERT INTO public.report_values(report_id, data) VALUES(target, p_values);
  ELSE
    SELECT r.status, r.helper_id, r.shift_id, r.segment_id
      INTO previous_status, existing_helper, existing_shift_id, existing_segment_id
      FROM public.reports r JOIN public.clients c ON c.id = r.client_id
     WHERE r.id = target AND r.client_id = p_client_id AND c.organization_id = p_organization_id
       AND r.deleted_at IS NULL FOR UPDATE OF r;
    IF private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'authentication_required'; END IF;
    IF private.can_save_report_target(p_organization_id,p_client_id,target,CASE WHEN p_status IN ('approved','remanded') THEN 'approve' ELSE 'edit' END) IS DISTINCT FROM true THEN RAISE EXCEPTION 'access_denied'; END IF;
    IF previous_status IS NULL THEN RAISE EXCEPTION 'report_not_found'; END IF;
    IF previous_status = 'approved' AND p_status <> 'remanded' THEN RAISE EXCEPTION 'approved_report_locked'; END IF;

    required_scope := CASE WHEN p_status IN ('approved', 'remanded') THEN approve_scope ELSE edit_scope END;
    IF required_scope = 'none' THEN RAISE EXCEPTION 'access_denied'; END IF;

    IF required_scope = 'assigned'
       AND existing_helper IS DISTINCT FROM actor
       AND NOT EXISTS (
         SELECT 1 FROM public.assignments a
          WHERE a.client_id = p_client_id
            AND (a.helper_id = actor OR (actor_staff_id IS NOT NULL AND a.staff_id = actor_staff_id))
       )
       AND NOT (
         actor_staff_id IS NOT NULL
         AND (
           EXISTS (
             SELECT 1 FROM public.shifts s
             JOIN public.shift_staffs ss ON ss.shift_id = s.id
              WHERE s.client_id = p_client_id
                AND s.organization_id = p_organization_id
                AND s.deleted_at IS NULL
                AND s.status <> 'cancelled'
                AND ss.staff_id = actor_staff_id
           )
           OR EXISTS (
             SELECT 1 FROM public.shifts s
             JOIN public.shift_segments seg ON seg.shift_id = s.id
             JOIN public.shift_segment_staffs sss ON sss.segment_id = seg.id
              WHERE s.client_id = p_client_id
                AND s.organization_id = p_organization_id
                AND s.deleted_at IS NULL
                AND s.status <> 'cancelled'
                AND sss.staff_id = actor_staff_id
           )
         )
       )
    THEN RAISE EXCEPTION 'access_denied'; END IF;

    effective_shift_id := COALESCE(p_shift_id, existing_shift_id);
    effective_segment_id := COALESCE(p_segment_id, existing_segment_id);
    IF effective_shift_id IS NULL THEN
      SELECT rs.shift_id INTO effective_shift_id
        FROM public.report_shifts rs
       WHERE rs.report_id = target
         AND rs.is_primary = true
       ORDER BY rs.created_at
       LIMIT 1;
    END IF;

    UPDATE public.reports SET start_at=p_start_at, end_at=p_end_at, status=p_status,
      shift_id=effective_shift_id, segment_id=effective_segment_id, actual_service_type_id=p_actual_service_type_id, updated_at=now(),
      approved_by=CASE WHEN p_status='approved' THEN actor WHEN p_status='remanded' THEN NULL ELSE approved_by END,
      approved_at=CASE WHEN p_status='approved' THEN now() WHEN p_status='remanded' THEN NULL ELSE approved_at END
     WHERE id=target;
    IF EXISTS (SELECT 1 FROM public.report_values rv WHERE rv.report_id=target) THEN
      UPDATE public.report_values SET data=p_values WHERE report_id=target;
    ELSE
      INSERT INTO public.report_values(report_id,data) VALUES(target,p_values);
    END IF;
  END IF;

  DELETE FROM public.report_actual_staffs WHERE report_id = target;
  INSERT INTO public.report_actual_staffs(report_id, staff_id, staff_role_id, sort_order)
  SELECT
    target,
    (item.value->>'staff_id')::uuid,
    NULLIF(item.value->>'staff_role_id', '')::uuid,
    item.ordinality::int - 1
  FROM jsonb_array_elements(normalized_actual_staffs) WITH ORDINALITY AS item(value, ordinality);

  IF effective_shift_id IS NOT NULL THEN
    UPDATE public.report_shifts
       SET is_primary = false
     WHERE report_id = target
       AND is_primary = true
       AND shift_id <> effective_shift_id;

    INSERT INTO public.report_shifts(report_id, shift_id, is_primary)
    VALUES (target, effective_shift_id, true)
    ON CONFLICT (report_id, shift_id)
    DO UPDATE SET is_primary = true;
  END IF;

  PERFORM private.capture_complete_report_version(target, actor, CASE WHEN p_report_id IS NULL THEN 'create' ELSE 'update:'||p_status END, p_session_id);
  INSERT INTO public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,session_id,details)
  VALUES(p_organization_id,actor,CASE WHEN p_report_id IS NULL THEN 'report.create' ELSE 'report.'||p_status END,
    'report',target::text,'success',p_session_id,jsonb_build_object('previousStatus',previous_status,'newStatus',p_status,'shiftId',effective_shift_id,'segmentId',effective_segment_id));
  IF private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF private.can_save_report_target(p_organization_id,p_client_id,target,CASE WHEN p_report_id IS NULL THEN 'create' WHEN p_status IN ('approved','remanded') THEN 'approve' ELSE 'edit' END) IS DISTINCT FROM true THEN RAISE EXCEPTION 'access_denied'; END IF;
  RETURN target;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_report_versioned(
  p_organization_id uuid,
  p_report_id uuid,
  p_client_id uuid,
  p_shift_id uuid,
  p_segment_id uuid,
  p_start_at timestamptz,
  p_end_at timestamptz,
  p_status text,
  p_values jsonb,
  p_expected_version bigint,
  p_idempotency_key uuid,
  p_session_id text DEFAULT NULL,
  p_actual_service_type_id uuid DEFAULT NULL,
  p_actual_staffs jsonb DEFAULT '[]'::jsonb,
  p_correction_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  target uuid := p_report_id;
  current_version bigint := 0;
  prior_revision uuid;
  latest_revision uuid;
  latest_version bigint;
  payload_hash text;
  existing_key public.report_mutation_keys%ROWTYPE;
  response jsonb;
  required_action text;
BEGIN
  IF actor IS NULL OR private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'authentication_required'; END IF;
  required_action := CASE WHEN target IS NULL THEN 'create' WHEN p_status IN ('approved','remanded') THEN 'approve' ELSE 'edit' END;
  IF p_expected_version IS NULL OR p_expected_version < 0 OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'version_and_idempotency_required';
  END IF;
  IF private.can_save_report_target(p_organization_id,p_client_id,target,required_action) IS DISTINCT FROM true THEN RAISE EXCEPTION 'access_denied'; END IF;
  IF target IS NULL THEN
    PERFORM private.enforce_database_capacity('new_report');
  END IF;

  payload_hash := encode(extensions.digest(convert_to(jsonb_build_object(
    'report_id', p_report_id, 'client_id', p_client_id, 'shift_id', p_shift_id,
    'segment_id', p_segment_id, 'start_at', p_start_at, 'end_at', p_end_at,
    'status', p_status, 'values', p_values, 'actual_service_type_id', p_actual_service_type_id,
    'actual_staffs', p_actual_staffs, 'correction_reason', p_correction_reason
  )::text, 'UTF8'), 'sha256'), 'hex');

  SELECT * INTO existing_key
  FROM public.report_mutation_keys
  WHERE organization_id = p_organization_id AND actor_id = actor
    AND idempotency_key = p_idempotency_key AND operation = 'save';
  IF FOUND THEN
    -- Do not disclose a stored receipt or key-conflict oracle outside current scope.
    IF private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'authentication_required'; END IF;
    IF COALESCE(existing_key.result->>'recordId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'access_denied'; END IF;
    IF private.can_save_report_target(p_organization_id,p_client_id,(existing_key.result->>'recordId')::uuid,required_action) IS DISTINCT FROM true THEN RAISE EXCEPTION 'access_denied'; END IF;
    IF existing_key.request_hash <> payload_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    RETURN existing_key.result || jsonb_build_object('replayed', true);
  END IF;

  IF target IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('report-save:' || target::text, 0));
    SELECT r.current_version, r.current_revision_id INTO current_version, prior_revision
    FROM public.reports r JOIN public.clients c ON c.id=r.client_id
    WHERE r.id=target AND r.client_id=p_client_id AND c.organization_id=p_organization_id AND c.deleted_at IS NULL AND r.deleted_at IS NULL FOR UPDATE OF r;
    IF NOT FOUND THEN RAISE EXCEPTION 'access_denied'; END IF;
    IF private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'authentication_required'; END IF;
    IF private.can_save_report_target(p_organization_id,p_client_id,target,required_action) IS DISTINCT FROM true THEN RAISE EXCEPTION 'access_denied'; END IF;
  END IF;
  IF current_version <> p_expected_version THEN
    RAISE EXCEPTION USING ERRCODE = 'CR409', MESSAGE = jsonb_build_object(
      'code', 'REPORT_VERSION_CONFLICT', 'expectedVersion', p_expected_version,
      'currentVersion', current_version, 'currentRevisionId', prior_revision
    )::text;
  END IF;

  IF prior_revision IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.reports r WHERE r.id = target AND r.status = 'approved'
  ) AND NULLIF(btrim(p_correction_reason), '') IS NULL THEN
    RAISE EXCEPTION 'correction_reason_required';
  END IF;

  target := public.save_report_atomic_v2(
    p_organization_id, p_report_id, p_client_id, p_shift_id, p_segment_id,
    p_start_at, p_end_at, p_status, p_values, p_session_id,
    p_actual_service_type_id, p_actual_staffs
  );

  SELECT rv.id, rv.version_number INTO latest_revision, latest_version
  FROM public.record_versions rv
  WHERE rv.resource_type = 'report' AND rv.resource_id = target
  ORDER BY rv.version_number DESC LIMIT 1;
  IF latest_revision IS NULL THEN RAISE EXCEPTION 'report_revision_missing'; END IF;

  UPDATE public.reports
  SET current_version = latest_version, current_revision_id = latest_revision
  WHERE id = target;

  IF prior_revision IS NOT NULL AND NULLIF(btrim(p_correction_reason), '') IS NOT NULL THEN
    INSERT INTO public.report_corrections(
      report_id, prior_revision_id, corrected_revision_id, reason, corrected_by
    ) VALUES (target, prior_revision, latest_revision, btrim(p_correction_reason), actor);
  END IF;

  response := jsonb_build_object(
    'recordId', target, 'revisionId', latest_revision,
    'version', latest_version, 'replayed', false
  );
  INSERT INTO public.report_mutation_keys(
    organization_id, actor_id, idempotency_key, operation, request_hash, result
  ) VALUES (p_organization_id, actor, p_idempotency_key, 'save', payload_hash, response);
  IF private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF private.can_save_report_target(p_organization_id,p_client_id,target,required_action) IS DISTINCT FROM true THEN RAISE EXCEPTION 'access_denied'; END IF;
  RETURN response;
END;
$$;


-- The direct approval, soft deletion and restore routes also bypass RLS.
CREATE OR REPLACE FUNCTION public.transition_reports_authorized(p_organization_id uuid,p_report_ids uuid[],p_transition text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_count integer; v_now timestamptz:=now();
BEGIN
  IF auth.uid() IS NULL OR private.is_session_active_at_write() IS DISTINCT FROM true OR NOT private.has_management_permission(p_organization_id,auth.uid(),'reports')
     OR p_transition NOT IN ('approve','remand') OR COALESCE(cardinality(p_report_ids),0) NOT BETWEEN 1 AND 100
     OR cardinality(p_report_ids)<>(SELECT count(DISTINCT x)::integer FROM unnest(p_report_ids) x) THEN
    RAISE EXCEPTION 'permission_denied_or_invalid' USING ERRCODE='42501';
  END IF;
  SELECT count(*) INTO v_count FROM public.reports r JOIN public.clients c ON c.id=r.client_id
   WHERE r.id=ANY(p_report_ids) AND c.organization_id=p_organization_id AND r.deleted_at IS NULL
     AND private.can_record_action_for_client(p_organization_id,c.id,'approve')
     AND ((p_transition='approve' AND r.status<>'draft') OR (p_transition='remand' AND r.status='approved'));
  IF v_count<>cardinality(p_report_ids) THEN RAISE EXCEPTION 'invalid_or_inaccessible_reports' USING ERRCODE='22023'; END IF;
  PERFORM r.id FROM public.reports r JOIN public.clients c ON c.id=r.client_id
   WHERE r.id=ANY(p_report_ids) AND c.organization_id=p_organization_id AND r.deleted_at IS NULL
     AND private.can_record_action_for_client(p_organization_id,c.id,'approve')
     AND ((p_transition='approve' AND r.status<>'draft') OR (p_transition='remand' AND r.status='approved')) ORDER BY r.id FOR UPDATE OF r;
  IF auth.uid() IS NULL OR private.is_session_active_at_write() IS DISTINCT FROM true OR NOT private.has_management_permission(p_organization_id,auth.uid(),'reports') THEN RAISE EXCEPTION 'permission_denied_or_invalid' USING ERRCODE='42501'; END IF;
  SELECT count(*) INTO v_count FROM public.reports r JOIN public.clients c ON c.id=r.client_id
   WHERE r.id=ANY(p_report_ids) AND c.organization_id=p_organization_id AND r.deleted_at IS NULL
     AND private.can_record_action_for_client(p_organization_id,c.id,'approve')
     AND ((p_transition='approve' AND r.status<>'draft') OR (p_transition='remand' AND r.status='approved'));
  IF v_count<>cardinality(p_report_ids) THEN RAISE EXCEPTION 'invalid_or_inaccessible_reports' USING ERRCODE='22023'; END IF;
  UPDATE public.reports SET status=CASE WHEN p_transition='approve' THEN 'approved' ELSE 'remanded' END,
    approved_by=CASE WHEN p_transition='approve' THEN auth.uid() ELSE NULL END,
    approved_at=CASE WHEN p_transition='approve' THEN v_now ELSE NULL END,updated_at=v_now
  WHERE id=ANY(p_report_ids);
  IF private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'permission_denied_or_invalid' USING ERRCODE='42501'; END IF;
END; $$;

CREATE OR REPLACE FUNCTION public.soft_delete_reports_authorized(
 p_organization_id uuid,p_report_ids uuid[],p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_count integer;
  v_years integer;
  v_legal_basis text;
  v_now timestamptz:=now();
  v_retention_until timestamptz;
BEGIN
  IF auth.uid() IS NULL OR private.is_session_active_at_write() IS DISTINCT FROM true OR COALESCE(cardinality(p_report_ids),0) NOT BETWEEN 1 AND 100
     OR cardinality(p_report_ids)<>(SELECT count(DISTINCT x)::integer FROM unnest(p_report_ids) x)
     OR length(trim(p_reason)) NOT BETWEEN 2 AND 500 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  SELECT retention_years, legal_basis INTO v_years, v_legal_basis FROM public.retention_policies
    WHERE organization_id=p_organization_id AND resource_type='report';
  IF v_years IS NULL THEN RAISE EXCEPTION 'retention_policy_missing' USING ERRCODE='22023'; END IF;
  v_retention_until := v_now+make_interval(years=>v_years);
  SELECT count(*) INTO v_count FROM public.reports r JOIN public.clients c ON c.id=r.client_id
   WHERE r.id=ANY(p_report_ids) AND c.organization_id=p_organization_id AND r.deleted_at IS NULL AND r.status<>'approved'
     AND private.can_record_action_for_client(p_organization_id,c.id,'delete');
  IF v_count<>cardinality(p_report_ids) THEN RAISE EXCEPTION 'invalid_or_inaccessible_reports' USING ERRCODE='22023'; END IF;
  PERFORM r.id FROM public.reports r JOIN public.clients c ON c.id=r.client_id
   WHERE r.id=ANY(p_report_ids) AND c.organization_id=p_organization_id AND r.deleted_at IS NULL AND r.status<>'approved'
     AND private.can_record_action_for_client(p_organization_id,c.id,'delete') ORDER BY r.id FOR UPDATE OF r;
  IF auth.uid() IS NULL OR private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  SELECT count(*) INTO v_count FROM public.reports r JOIN public.clients c ON c.id=r.client_id
   WHERE r.id=ANY(p_report_ids) AND c.organization_id=p_organization_id AND r.deleted_at IS NULL AND r.status<>'approved'
     AND private.can_record_action_for_client(p_organization_id,c.id,'delete');
  IF v_count<>cardinality(p_report_ids) THEN RAISE EXCEPTION 'invalid_or_inaccessible_reports' USING ERRCODE='22023'; END IF;
  UPDATE public.reports SET deleted_at=v_now,deleted_by=auth.uid(),deletion_reason=trim(p_reason),
    retention_until=v_retention_until,updated_at=v_now WHERE id=ANY(p_report_ids);
  IF private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('retentionUntil',v_retention_until,'legalBasis',v_legal_basis);
END; $$;

CREATE OR REPLACE FUNCTION public.restore_reports_authorized(p_organization_id uuid,p_report_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_count integer;
BEGIN
  IF auth.uid() IS NULL OR private.is_session_active_at_write() IS DISTINCT FROM true OR COALESCE(cardinality(p_report_ids),0) NOT BETWEEN 1 AND 100
     OR cardinality(p_report_ids)<>(SELECT count(DISTINCT x)::integer FROM unnest(p_report_ids) x)
    THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  SELECT count(*) INTO v_count FROM public.reports r JOIN public.clients c ON c.id=r.client_id
   WHERE r.id=ANY(p_report_ids) AND c.organization_id=p_organization_id AND r.deleted_at IS NOT NULL
     AND private.can_record_action_for_client(p_organization_id,c.id,'delete');
  IF v_count<>cardinality(p_report_ids) THEN RAISE EXCEPTION 'invalid_or_inaccessible_reports' USING ERRCODE='22023'; END IF;
  PERFORM r.id FROM public.reports r JOIN public.clients c ON c.id=r.client_id
   WHERE r.id=ANY(p_report_ids) AND c.organization_id=p_organization_id AND r.deleted_at IS NOT NULL
     AND private.can_record_action_for_client(p_organization_id,c.id,'delete') ORDER BY r.id FOR UPDATE OF r;
  IF auth.uid() IS NULL OR private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
  SELECT count(*) INTO v_count FROM public.reports r JOIN public.clients c ON c.id=r.client_id
   WHERE r.id=ANY(p_report_ids) AND c.organization_id=p_organization_id AND r.deleted_at IS NOT NULL
     AND private.can_record_action_for_client(p_organization_id,c.id,'delete');
  IF v_count<>cardinality(p_report_ids) THEN RAISE EXCEPTION 'invalid_or_inaccessible_reports' USING ERRCODE='22023'; END IF;
  UPDATE public.reports SET deleted_at=NULL,deleted_by=NULL,deletion_reason=NULL,retention_until=NULL,updated_at=now()
    WHERE id=ANY(p_report_ids);
  IF private.is_session_active_at_write() IS DISTINCT FROM true THEN RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023'; END IF;
END; $$;
