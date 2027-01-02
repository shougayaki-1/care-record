type ToolName = 'prepare_work_action_prefill' | 'read_work_receipt' | 'prepare_role_update' | 'propose_shift_create_segments' | 'get_shift_update_batch_result' | 'prepare_payroll_operation' | 'get_payroll_operation_receipt' | 'prepare_record_prefill' | 'prepare_internal_work_prefill' | 'prepare_client_assignments' | 'prepare_business_alert_preferences' | 'review_supplied_policy' | 'draft_shift_patterns' | 'prepare_form_document_candidate' | 'read_admin_attendance' | 'read_payroll_target_status' | 'read_my_work_overview' | 'review_import_candidates' | 'get_my_dashboard' | 'search_manual' | 'get_workspace_capabilities' | 'get_attendance_review' | 'get_business_alert_status' | 'prepare_master_edit' | 'get_master_edit_result' | 'prepare_shift_updates_batch' | 'find_import_shift_candidates' | 'submit_record_candidates_batch' | 'prepare_record_transition_batch' | 'get_record_transition_batch_result' | 'prepare_record_transition' | 'get_record_transition_result' | 'get_record_edit_template' | 'prepare_record_edit' | 'get_record_edit_result' | 'prepare_shift_cancel' | 'get_shift_cancel_result' | 'propose_shift_create' | 'get_shift_create_result' | 'get_shift_update_template' | 'prepare_shift_update' | 'get_shift_update_result' | 'get_monthly_statistics' | 'list_billing_unrecorded_shifts' | 'review_billing_records' | 'check_record_quality' | 'propose_shift_change' | 'list_staff_availability' | 'list_approval_queue' | 'list_records' | 'get_record' | 'search_people' | 'list_workspaces' | 'get_record_form' | 'submit_record_candidate' | 'list_shifts' | 'get_shift';
type ObservationOptions = { now?: () => number; traceId?: () => string; emit?: (line: string) => void };

/** Operational counters only. Never serialize tool arguments, results or exceptions. */
export async function observeMcpTool<T>(tool: ToolName, operation: () => Promise<T>, options: ObservationOptions = {}): Promise<T> {
  let timing: { now: () => number; started: number; traceId: string } | undefined;
  try {
    const now = options.now ?? (() => performance.now());
    const started = now();
    const traceId = (options.traceId ?? (() => crypto.randomUUID()))();
    timing = { now, started, traceId };
  } catch { /* no reliable diagnostics for this call */ }

  let completed: { result: T } | undefined;
  try {
    const result = await operation();
    completed = { result };
    return result;
  } finally {
    if (timing) {
      // Timing, classification and emission are best effort. None can mask the
      // business outcome or turn an already committed candidate into a failure.
      try {
        const result = completed?.result;
        const object = result !== null && typeof result === 'object' ? result as Record<string, unknown> : {};
        const structured = object.structuredContent !== null && typeof object.structuredContent === 'object'
          ? object.structuredContent as Record<string, unknown> : {};
        const outcome = !completed || object.isError === true ? 'error'
          : structured.status === 'needs_clarification' ? 'needs_clarification' : 'success';
        const elapsed = timing.now() - timing.started;
        const event = {
          event: 'mcp.tool.completed', tool, outcome, trace_id: timing.traceId,
          duration_ms: Number.isFinite(elapsed) ? Math.max(0, Math.round(elapsed)) : 0,
        };
        (options.emit ?? console.info)(JSON.stringify(event));
      } catch { /* delivery is unverified */ }
    }
  }
}
