import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@^2.0.0';
import { withOAuthProtectedResource, withSupabase } from 'npm:@supabase/server@^1.6.0';
import { z } from 'npm:zod@^4.3.6';
import formTemplate from '../_shared/default-form-template.json' with { type: 'json' };
import { type FormItem } from '../_shared/validate-candidate.ts';
import { prepareImportCandidate } from '../_shared/prepare-import-candidate.ts';
import { prepareImportBatch, mergeImportBatchResults } from '../_shared/prepare-import-batch.ts';
import { checkRecordQuality } from '../_shared/record-quality.ts';
import { reviewBillingRecords } from '../_shared/billing-record-review.ts';
import { statisticsResourceUri, statisticsHtml, statisticsHandoff } from '../_shared/mcp-statistics-app.ts';
import { summarizeKpiSource } from '../_shared/statistics-kpi-source.ts';
import { attendanceSelector, readAttendanceReview } from '../_shared/attendance-review.ts';
import { importReviewInputSchema, validateImportReviewResult } from '../_shared/mcp-import-review.ts';
import { importReceiptResourceUri, importReceiptHtml } from '../_shared/mcp-import-receipt-app.ts';
import { approvalQueueResourceUri, approvalQueueHtml } from '../_shared/mcp-approval-queue-app.ts';
import { myOverviewSelector, myOverviewUri, readMyOverview } from '../_shared/mcp-my-overview.ts';
import { myOverviewReadSelector, readMyOverviewSection } from '../_shared/mcp-my-overview-read.ts';
import { myOverviewHtml } from '../_shared/mcp-my-overview-app.ts';
import { searchManualGuidance } from '../_shared/mcp-manual-guidance.ts';
import { readClientRecordForm } from '../_shared/mcp-client-record-form.ts';
import { recordEntryGuidance, recordWorkflowGuidance, editProposalReviewUrl, editReceiptGuidance } from '../_shared/mcp-record-workflow.ts';
import { observeMcpTool } from '../_shared/mcp-observability.ts';
import { normalImportRecordUrl, importShiftReadGuidance, isImportShiftWindow, japanBusinessDate, matchImportShifts,
  parseImportShiftInstant } from '../_shared/match-import-shifts.ts';

import { clientAssignmentReviewInput, reviewClientAssignments } from '../_shared/mcp-master-settings-review.ts';
import { businessAlertReviewInput, reviewBusinessAlertPreference } from '../_shared/mcp-business-alert-review.ts';
import { policyReviewSelector, reviewSuppliedPolicy } from '../_shared/mcp-policy-review.ts';
import { shiftAppResourceUri, shiftAppHtml } from '../_shared/mcp-shift-app.ts';
import { shiftPatternDraftInput, planShiftPatternDrafts } from '../_shared/mcp-shift-pattern-tools.ts';
import { formDocumentCandidateInput, prepareFormDocumentTool } from '../_shared/mcp-form-document-tool.ts';
import { adminAttendanceSelector, readAdminAttendance } from '../_shared/mcp-admin-attendance.ts';
import { payrollTargetStatusSelector, readPayrollTargetStatus } from '../_shared/mcp-payroll-target-status.ts';

import { internalWorkPrefillSelector, prepareInternalWorkPrefill } from '../_shared/mcp-internal-work-prefill.ts';

import { recordPrefillInput, prepareRecordPrefill } from '../_shared/mcp-record-prefill-tool.ts';

import { candidateReviewResourceUri, candidateReviewHtml } from '../_shared/mcp-candidate-review-app.ts';
import { preparePayrollOperationSelector,preparePayrollOperation,payrollOperationReceiptSelector,readPayrollOperationReceipt } from '../_shared/mcp-payroll-operation.ts';

import { roleAssignmentDraftInput, prepareRoleAssignmentDraft } from '../_shared/mcp-role-assignment-draft.ts';

import { workActionPrefillSelector,prepareWorkActionPrefill } from '../_shared/mcp-work-action-prefill.ts';
import { workReceiptSelector,readWorkReceipt } from '../_shared/mcp-work-receipt.ts';

const template = formTemplate as FormItem[];
const uuid = z.uuid();
const shortText = z.string().max(255);
const optionalReadText = z.string().max(255).nullable();
const kpiStaffCount = z.number().int().min(0).max(200);
const kpiTimeValue = z.union([z.string().max(100), z.number(), z.null()]);
const kpiSource = z.object({
  shifts: z.array(z.object({ start_at: z.string(), end_at: z.string(), staff_count: kpiStaffCount, client_visible: z.boolean() })).max(5000),
  reports: z.array(z.object({ start_at: z.string(), end_at: z.string(), status: z.string(), staff_count: kpiStaffCount,
    client_visible: z.boolean(), service_time: kpiTimeValue, travel_time: kpiTimeValue })).max(5000),
  internal_work: z.array(z.object({ start_at: z.string(), end_at: z.string(), status: z.string(), work_hours: z.number() })).max(5000),
});
const recordInput = z.object({
  meta: z.object({
    date: optionalReadText,
    start_at: optionalReadText,
    end_at: optionalReadText,
    client_name: optionalReadText,
    helper_names: z.array(z.string().max(255)).max(10),
    travel_time_hours: z.number().min(0).max(24).nullable().optional(),
  }),
  values: z.record(z.string().max(100), z.unknown()),
  confidence: z.enum(['high', 'medium', 'low']).default('medium'),
  warnings: z.array(z.string().max(300)).max(30).default([]),
});

const appOrigin = Deno.env.get('APP_ORIGIN')?.replace(/\/$/, '');
const connectionError = '処理できませんでした。接続状態を確認し、必要なら再接続してください。';

// A successful shift search always returns a page, even for zero rows.
const shiftSearchPage = z.object({
  shifts: z.array(z.object({ id: z.guid() })).max(100),
  has_more: z.boolean(),
  limit: z.number().int().min(1).max(100),
  offset: z.number().int().min(0).max(10000),
});

// Candidate matching needs stronger evidence than a display-only shift list.
const importShiftReadPage = shiftSearchPage.extend({
  shifts: z.array(z.object({
    id: z.guid(),
    organization_id: z.guid(),
    client_id: z.guid(),
    start_at: z.iso.datetime({ offset: true }),
    end_at: z.iso.datetime({ offset: true }),
    status: z.string().nullable(),
  })).max(100),
});

// A missing shift legitimately returns a null proposal; availability always
// returns a page, even if there are no candidates.
const shiftProposalResult = z.object({
  shift_id: z.guid(),
  before: z.object({ id: z.guid(), organization_id: z.guid() }),
  proposal: z.object({ start_at: z.string(), end_at: z.string(), staff_id: z.guid() }),
  overlap: z.boolean(),
  assigned_to_client: z.boolean().nullable(),
  status: z.enum(['overlap', 'needs_confirmation']),
  unverified: z.array(z.string()),
}).nullable();
const staffAvailabilityResult = z.object({
  candidates: z.array(z.object({
    staff_id: z.guid(), name: z.string(), overlap: z.boolean(),
    assigned_to_client: z.boolean().nullable(),
    status: z.enum(['overlap', 'needs_confirmation']),
  })).max(100),
  has_more: z.boolean(),
  limit: z.number().int(),
  offset: z.number().int(),
  unverified: z.array(z.string()),
});

// Keep the full existing private.mcp_shift_json projection; optional values
// below are nullable SQL columns, not optional keys. Do not strip extensions.
const shiftDetailTime = z.iso.datetime({ offset: true });
const shiftDetailStaff = z.looseObject({ id: z.guid(), name: z.string() });
const shiftDetailSegment = z.looseObject({
  id: z.guid(), service_type_id: z.guid().nullable(),
  start_at: shiftDetailTime, end_at: shiftDetailTime, sort_order: z.number().int(),
  staffs: z.array(shiftDetailStaff),
});
const shiftDetail = z.looseObject({
  id: z.guid(), organization_id: z.guid(), client_id: z.guid(),
  client_name: z.string().nullable(), title: z.string().nullable(),
  start_at: shiftDetailTime, end_at: shiftDetailTime, business_date: z.iso.date(),
  status: z.string().nullable(), cancel_reason: z.string().nullable(), google_sync_status: z.string().nullable(),
  report_statuses: z.array(z.looseObject({ id: z.guid(), status: z.string().nullable(), is_primary: z.boolean() })),
  staffs: z.array(shiftDetailStaff),
  segments: z.array(shiftDetailSegment),
}).nullable();

function assertShiftReadWindow(startAt: string, endAt: string): void {
  // PostgreSQL retains finer precision than Date.parse. Leave those boundary
  // cases (and any timestamp JS cannot compare) to the existing database rule.
  if (/\.\d{4}/.test(startAt) || /\.\d{4}/.test(endAt)) return;
  const duration = Date.parse(endAt) - Date.parse(startAt);
  if (Number.isFinite(duration) && (duration <= 0 || duration > 86_400_000)) {
    throw new Error('開始時刻より後、24時間以内の終了時刻を指定してください。');
  }
}

async function readShiftToolResult<S extends z.ZodType>(
  schema: S,
  read: () => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<z.output<S>> {
  try {
    const { data, error } = await read();
    if (error || !schema.safeParse(data).success) throw new Error(connectionError);
    // Validate the contract without stripping additional fields or changing
    // the structured/text representation of valid results.
    return data as z.output<S>;
  } catch {
    // The SDK uses thrown messages as tool text. Never surface raw RPC or
    // transport replies and do not retry the read automatically.
    throw new Error(connectionError);
  }
}

// PostgreSQL emits canonical UUIDs without constraining their version/variant.
const formWorkspaces = z.array(z.object({ id: z.guid(), name: z.string() }));
const formStaffNames = z.array(z.string());
const capabilityPurpose = z.enum(['workspace', 'record_import', 'record_review', 'shifts', 'attendance', 'payroll', 'statistics', 'business_alerts', 'own_work', 'admin_attendance', 'payroll_target', 'attendance_material', 'client_assignments', 'account_roles']);
const capabilityGuidance: Record<z.infer<typeof capabilityPurpose>, { tool: string; path: string }> = {
  workspace: { tool: 'list_workspaces', path: '/app/profile' },
  record_import: { tool: 'get_record_form', path: '/app/record' },
  record_review: { tool: 'list_approval_queue', path: '/app/reports' },
  shifts: { tool: 'list_shifts', path: '/app/shifts/manage' },
  attendance: { tool: 'read_my_work_overview', path: '/app/attendance-v2/me/connector' },
  payroll: { tool: 'read_my_work_overview', path: '/app/attendance-v2/me/connector' },
  own_work: { tool: 'read_my_work_overview', path: '/app/attendance-v2/me/connector' },
  admin_attendance: { tool: 'read_admin_attendance', path: '/app/attendance-v2/me/connector' },
  payroll_target: { tool: 'read_payroll_target_status', path: '/app/attendance-v2/payroll' },
  attendance_material: { tool: 'get_attendance_review', path: '/app/attendance-v2/me/connector' },
  client_assignments: { tool: 'prepare_client_assignments', path: '/app/clients' },
  account_roles: { tool: 'prepare_role_update', path: '/app/accounts' },
  statistics: { tool: 'get_monthly_statistics', path: '/app/statistics' },
  business_alerts: { tool: 'get_business_alert_status', path: '/app/profile' },
};

async function readFormDependency<T>(
  schema: z.ZodType<T>,
  read: () => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T> {
  try {
    const { data, error } = await read();
    if (error) throw new Error(connectionError);
    return schema.parse(data === null ? [] : data);
  } catch {
    // The MCP SDK uses thrown exception messages; do not expose an upstream
    // transport or shape-validation error as tool text.
    throw new Error(connectionError);
  }
}

async function requireImportWorkspace(
  organizationId: string,
  read: () => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<void> {
  // Validate the whole membership reply before accepting any one organization.
  const workspaces = await readFormDependency(formWorkspaces, read);
  const ids = new Set(workspaces.map(item => item.id.toLowerCase()));
  if (ids.size !== workspaces.length || !ids.has(organizationId.toLowerCase())) throw new Error(connectionError);
}

Deno.serve(withOAuthProtectedResource(withSupabase({ auth: 'user' }, async (request, { supabase }) => {
  const handler = createMcpHandler(() => {
    const server = new McpServer(
      { name: 'care-record-import', version: '0.1.0' },
      {
        instructions: '公開手順・設定先は search_manual で検索できます。個人名や記録内容を検索語に含めず、現在値・利用可否は既存の許可済み照会で確認してください。事業所は list_workspaces で本人に所属するものから選び、必要に応じて get_workspace_capabilities で確認済み範囲と正規案内を確認してください。機能の利用可否や外部AI提供条件を推測しないでください。Web案内ではMCPで選択した事業所へ切り替えてから確認してください。候補・変更案と正式処理は別です。確認URLが返された場合はCareRecordで本人が確認し、結果照会で完了を確認してください。勤怠の許可済み資料は get_attendance_review の指定用途・資料のみ確認できます。添付PDFはAIクライアント側で読み取ってください。このサーバーはOCRを実行しません。事業所とフォームを取得し、フォームの項目名・選択肢を先に確認してください。不明な値を推測せず、submit_record_candidate が返す質問を利用者に選択肢と自由記入で尋ねてから再送信してください。利用者が「このまま送信」を選んだ場合は send_anyway=true で送信できます。送信後は管理者が原本と照合します。',
      },
    );

    const shiftMime = 'text/html;profile=mcp-app';
    const shiftMeta = { ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true } };
    server.registerResource('shift-v1', shiftAppResourceUri, { title: 'シフトと候補の確認', mimeType: shiftMime, _meta: shiftMeta }, () => ({
      contents: [{ uri: shiftAppResourceUri, mimeType: shiftMime, text: shiftAppHtml(appOrigin), _meta: shiftMeta }],
    }));
    server.registerTool('prepare_record_prefill', {
      title: '提供記録の入力候補を作る',
      description: '指定された利用者・記録版・現在の記録フォームに一致する回答候補を返します。確認済み日時・サービス・職員ID・区間・交通費の候補も指定できます。本人が既存画面に貼り付けて確認・反映し、通常の保存または提出を行います。正式な保存・承認は行いません。',
      inputSchema: recordPrefillInput,
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async args=>observeMcpTool('prepare_record_prefill',async()=>prepareRecordPrefill(args,appOrigin,(name,params)=>supabase.rpc(name,params))));
    server.registerTool('prepare_work_action_prefill', {
      title:'勤務補完・休暇の申請候補を作成',
      description:'本人が確認した対象職員・日付・勤務補完または休暇の内容をcandidateに指定します。本人staff_idは許可済みのread_my_work_overview（attendance）で確定できます。対象IDや差戻しIDが不明なら正規Webを案内し推測しないでください。保存しない入力候補を生成し、既存Webで本人が確認・正式申請します。',
      inputSchema:z.object({candidate:workActionPrefillSelector}),
      annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false},
    },async ({candidate})=>observeMcpTool('prepare_work_action_prefill',async()=>{
      const output=await prepareWorkActionPrefill(candidate,()=>supabase.rpc('list_mcp_workspaces'),appOrigin);
      return {structuredContent:output,content:[{type:'text',text:JSON.stringify(output)}]};
    }));
    server.registerTool('read_work_receipt', {
      title:'正式な勤怠操作の結果を照会',
      description:'CareRecordで発行された照会座標をreceiptに指定し、明示許可された本人または管理者の範囲で実際の処理結果と現在の状態を確認します。原本本文・給与額・自動再送は扱いません。',
      inputSchema:z.object({receipt:workReceiptSelector}),
      annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false},
    },async ({receipt})=>observeMcpTool('read_work_receipt',async()=>{
      const output=await readWorkReceipt(receipt,params=>supabase.rpc('read_mcp_work_receipt',params));
      return {structuredContent:output,content:[{type:'text',text:JSON.stringify(output)}]};
    }));
    server.registerTool('prepare_internal_work_prefill', {
      title: '内勤実績の入力候補を作成',
      description: '本人が提示・確認した事業所・職員・実勤務日時・内容を既存Webフォームへ引き継ぐ入力候補を作ります。本人staff_idは許可済みのread_my_work_overview（attendance）で確定できます。対象IDが不明なら正規Webを案内し推測しないでください。保存・承認はしません。',
      inputSchema: internalWorkPrefillSelector,
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async args => observeMcpTool('prepare_internal_work_prefill', async () => {
      const output=await prepareInternalWorkPrefill(args,()=>supabase.rpc('list_mcp_workspaces'),appOrigin);
      return {structuredContent:output,content:[{type:'text',text:JSON.stringify(output)}]};
    }));
    server.registerTool('prepare_role_update', {
      title:'アカウントのロール増減候補',
      description:'明示された現在ロールIDと増減だけを比較する保存しない案です。対象・現在権限・危険性はWebで本人が確認し、正式保存します。自己・オーナー・危険ロールの候補反映なし。',
      inputSchema:roleAssignmentDraftInput,
      annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false},
    },async args=>observeMcpTool('prepare_role_update',async()=>{
      await requireImportWorkspace(args.organization_id,()=>supabase.rpc('list_mcp_workspaces'));
      const output=prepareRoleAssignmentDraft(args,appOrigin??null);
      return {structuredContent:output,content:[{type:'text',text:JSON.stringify(output)}]};
    }));
    server.registerTool('prepare_client_assignments', {
      title: '担当・通常交通費の差分候補',
      description: '利用者が明示した担当一覧と希望変更を比較する保存しない候補です。現在の全担当・在籍・権限は取得しません。正規Webで確認して保存します。',
      inputSchema: clientAssignmentReviewInput,
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async args => observeMcpTool('prepare_client_assignments', async () => {
      await requireImportWorkspace(args.organization_id, () => supabase.rpc('list_mcp_workspaces'));
      const output = reviewClientAssignments(args, appOrigin ?? null);
      return { structuredContent: output, content: [{ type:'text', text: JSON.stringify(output) }] };
    }));
    server.registerTool('prepare_business_alert_preferences', {
      title: '本人の業務通知設定の変更候補',
      description: '本人の現在の業務通知設定と希望設定を比較します。保存・自動配信・配信確認は行いません。変更は正規Webで本人が確認します。',
      inputSchema: businessAlertReviewInput,
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async args => observeMcpTool('prepare_business_alert_preferences', async () => {
      const output = await reviewBusinessAlertPreference(args, appOrigin ?? null, id => supabase.rpc('get_mcp_business_alert_status',{p_organization_id:id}));
      return { structuredContent: output, content: [{ type:'text', text: JSON.stringify(output) }] };
    }));
    server.registerTool('review_supplied_policy', {
      title: '提示された勤務・給与規程の差分を確認',
      description: '明示された設定スナップショットと規程候補のみを比較します。現行設定・権限・法的妥当性・給与試算は確認せず、保存もしません。',
      inputSchema: policyReviewSelector,
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async args => observeMcpTool('review_supplied_policy', async () => {
      const output = reviewSuppliedPolicy(args, appOrigin);
      return { structuredContent: output, content: [{ type:'text', text: JSON.stringify(output) }] };
    }));
    server.registerTool('draft_shift_patterns', {
      title: '確認済み勤務表から週次ひな形候補を作る',
      description: '本人が提供・確認した対象月の構造化行のみを扱い、未解決行はschedule:nullとします。規則・例外を候補化しますが保存しません。正規Webのひな形フォームで候補を確認して保存・展開します。',
      inputSchema: shiftPatternDraftInput,
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async args => observeMcpTool('draft_shift_patterns', async () => {
      const {data,error} = await supabase.rpc('check_mcp_shift_read',{p_organization_id:args.organization_id});
      if(error||data!==true)throw new Error(connectionError);
      const output=planShiftPatternDrafts(args,appOrigin);
      return { structuredContent:output,content:[{type:'text',text:JSON.stringify(output)}] };
    }));
    server.registerTool('prepare_form_document_candidate', {
      title:'帳票からの設問候補を整理',
      description:'資料から抽出した設問定義・固定項目・表現不能項目と根拠箇所を整理します。実記録の本文は含めません。保存は行いません。',
      inputSchema:formDocumentCandidateInput,
      annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false},
    },async ({candidate})=>observeMcpTool('prepare_form_document_candidate',async()=>prepareFormDocumentTool(candidate)));
    server.registerTool('read_admin_attendance', {
      title:'許可された職員の勤務状況・期間締め状態を確認',
      description:'別途本人が明示許可した接続の事業所責任者のみ、指定された職員と期間の既存勤怠投影を取得します。原本本文・給与金額・正式更新は扱いません。pendingCountは勤怠申請だけで原本承認は別、締めstatus=readyは締め可能であって締め済みではなく、history.currentを確認します。再計算queued/retryは再送せず状態確認します。',
      inputSchema:adminAttendanceSelector,
      annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false},
    },async args=>observeMcpTool('read_admin_attendance',async()=>{
      const output=await readAdminAttendance(args,params=>supabase.rpc('read_mcp_admin_attendance',params),appOrigin);
      return {structuredContent:output,content:[{type:'text',text:JSON.stringify(output)}]};
    }));
    server.registerTool('prepare_payroll_operation', {
      title:'給与の正規操作を準備',
      description:'明示許可された同一職員・契約・期間について既存の状態と指定操作を照合し、正規Webで本人が操作するための入口を示します。給与額や正式処理を扱いません。',
      inputSchema:preparePayrollOperationSelector,
      annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false},
    },async args=>observeMcpTool('prepare_payroll_operation',async()=>{
      const output=await preparePayrollOperation(args,params=>supabase.rpc('read_mcp_payroll_target_status',params),appOrigin);
      return {structuredContent:output,content:[{type:'text',text:JSON.stringify(output)}]};
    }));
    server.registerTool('get_payroll_operation_receipt', {
      title:'給与の正規操作結果を照会',
      description:'同一対象・期間・本人がWebで実行した操作の照会用IDを指定して、実際の記録を確認します。給与金額、支給状態、端末のCSV保存は確認しません。',
      inputSchema:payrollOperationReceiptSelector,
      annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false},
    },async args=>observeMcpTool('get_payroll_operation_receipt',async()=>{
      const output=await readPayrollOperationReceipt(args,params=>supabase.rpc('get_mcp_payroll_operation_receipt',params));
      return {structuredContent:output,content:[{type:'text',text:JSON.stringify(output)}]};
    }));
    server.registerTool('read_payroll_target_status', {
      title:'明示許可された職員・給与期間の処理状態を確認',
      description:'既存の給与閲覧権限を持つ事業所責任者が対象職員・契約・期間を明示許可した場合のみ、正式給与の状態と不足理由を確認します。給与金額・明細内容・正式更新は扱いません。',
      inputSchema:payrollTargetStatusSelector,
      annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false},
    },async args=>observeMcpTool('read_payroll_target_status',async()=>{
      const output=await readPayrollTargetStatus(args,params=>supabase.rpc('read_mcp_payroll_target_status',params),appOrigin);
      return {structuredContent:output,content:[{type:'text',text:JSON.stringify(output)}]};
    }));

    server.registerTool('search_manual', {
      title: '操作手順・設定先を探す',
      description: '公開マニュアルの手順と正規リンクを検索します。個人名や記録内容を含めない一般的な検索語を使用してください。画面別のおすすめを探す場合は query に公開ガイドの画面ID（例 settings.ai または settings.attendance）を指定してください。現在の事業所設定・権限・記録・給与条件は取得しません。必要なら get_workspace_capabilities と既存の許可済み照会を使用してください。',
      inputSchema: z.strictObject({ query: z.string().max(200).regex(/\S/u, '検索語または公開ガイドの画面IDを指定してください。') }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async ({ query }) => observeMcpTool('search_manual', async () => {
      const output = searchManualGuidance(query, appOrigin);
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    const myOverviewMime = 'text/html;profile=mcp-app';
    const myOverviewMeta = { ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true } };
    server.registerResource('my-overview-v1', myOverviewUri, {
      title: 'マイ業務の確認先',
      mimeType: myOverviewMime,
      _meta: myOverviewMeta,
    }, () => ({
      contents: [{ uri: myOverviewUri, mimeType: myOverviewMime, text: myOverviewHtml(appOrigin), _meta: myOverviewMeta }],
    }));
    server.registerTool('get_my_dashboard', {
      _meta: { ui: { resourceUri: myOverviewUri }, 'ui/resourceUri': myOverviewUri },
      title: 'マイ業務の確認先と指定した許可資料',
      description: '所属事業所で自分のシフト・記録・勤務・休暇・公開給与明細を確認する正規Web画面を案内します。dayは表示日（JST）であり給与の締め月とは別です。各業務のデータは取得しません。利用者が本人公開済み総額の許可資料IDを明示選択した場合だけ、own_payroll_resource_idに指定してその控除前総額を取得できます。IDは推測・列挙せず、照会許可画面で確認してください。所属は各業務の権限を保証しません。',
      inputSchema: myOverviewSelector,
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async args => observeMcpTool('get_my_dashboard', async () => {
      const output = await readMyOverview(args, (name, params) => supabase.rpc(name, params), appOrigin);
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('read_my_work_overview', {
      _meta: {ui:{resourceUri:myOverviewUri},'ui/resourceUri':myOverviewUri},
      title: '本人の勤務情報・公開明細一覧を確認',
      description: '本人と紐付いた職員に限定し、JSTの開始日を含み終了日を含まない最大31日間のシフト・提供記録・勤務実績と休暇や修正状態・本人公開済み給与明細メタデータのいずれかを確認します。本人の明示許可と既存機能の権限が必要です。勤務照会成功時は現在の本人staff_idを本人候補作成に使用できます。pendingCountは勤怠申請のみで原本の承認待ちは含みません。給与金額、明細本文、正式訂正履歴全件は取得しません。利用できない場合はCareRecordの本人用連携設定（/app/attendance-v2/me/connector）で確認してください。',
      inputSchema: myOverviewReadSelector,
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async args => observeMcpTool('read_my_work_overview', async () => {
      const output = await readMyOverviewSection(args, params => supabase.rpc('read_mcp_my_overview', params),appOrigin);
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('get_attendance_review', {
      title: '勤怠の許可済み資料を確認',
      description: '指定された事業所・用途・資料に限り、本人に公開済みの総額、試算、または提案を確認します。申請・承認・確定・送信はできません。',
      inputSchema: attendanceSelector,
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async args => observeMcpTool('get_attendance_review', async () => {
      const output = await readAttendanceReview(args, params => supabase.rpc('read_mcp_attendance_review', params));
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('list_workspaces', {
      title: '所属する事業所を確認',
      description: 'サインイン中の利用者が所属する事業所を一覧し、業務の対象を選びます。所属は個別機能の利用許可・外部AI提供条件の成立を意味しません。',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async () => observeMcpTool('list_workspaces', async () => {
      let workspaces: { id: string; name: string }[];
      try {
        const { data, error } = await supabase.rpc('list_mcp_workspaces');
        const rows = data === null ? [] : data;
        if (error || !Array.isArray(rows)) throw new Error(connectionError);
        const organizationId = z.guid();
        const seen = new Set<string>();
        workspaces = rows.map((item: { id?: unknown; name?: unknown } | null) => {
          const id = organizationId.safeParse(item?.id);
          if (!id.success || typeof item?.name !== 'string') throw new Error(connectionError);
          const key = id.data.toLowerCase();
          if (seen.has(key)) throw new Error(connectionError);
          seen.add(key);
          return { id: id.data, name: item.name };
        });
      } catch {
        // The MCP SDK uses thrown error messages as tool text. Keep transport
        // and response-decoding errors on the same public failure path.
        throw new Error(connectionError);
      }
      return { structuredContent: { workspaces }, content: [{ type: 'text', text: JSON.stringify({ workspaces }) }] };
    }));

    // The own subscription RPC has one public response shape, including its
    // stopped-by-default reply. A missing read is not a stopped preference.
    const ownAlertPreference = z.strictObject({
      enabled: z.boolean(),
      frequency: z.enum(['daily', 'weekly']),
      pending_reports: z.boolean(),
      unassigned_shifts: z.boolean(),
    });
    // No control RPCs are granted to the MCP OAuth role. A membership read
    // establishes only selection eligibility; never infer a feature's permission
    // or processing conditions from it. The one supported feature check is the
    // existing own-alert-preference RPC, which exposes no other user's state.
    server.registerTool('get_workspace_capabilities', {
      title: '事業所と機能の確認状況',
      description: '指定事業所における目的別の確認状況を案内します。本人の勤怠・給与明細日付と版は own_work、管理者の勤怠は admin_attendance、職員・契約別の給与状況は payroll_target、許可済み個別資料は attendance_material を選びます。所属や読取の成功は個別機能の正式操作権限・外部AI提供条件を保証しません。確認できない状態を利用可と推測しません。',
      inputSchema: z.strictObject({ organization_id: uuid, purpose: capabilityPurpose }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async ({ organization_id, purpose }) => observeMcpTool('get_workspace_capabilities', async () => {
      const reply = (
        status: 'available' | 'unavailable' | 'unverified',
        message: string,
        guidance: { tool: string; path: string },
        failedRead = false,
      ) => {
        const output = {
          purpose, status, message, suggested_tool: guidance.tool,
          web_url: appOrigin ? `${appOrigin}${guidance.path}` : null,
        };
        return {
          structuredContent: output, content: [{ type: 'text' as const, text: JSON.stringify(output) }],
          ...(failedRead ? { isError: true } : {}),
        };
      };
      let member: boolean;
      try {
        const { data, error } = await supabase.rpc('list_mcp_workspaces');
        if (error) throw new Error(connectionError);
        // Missing or malformed results must not masquerade as a denied workspace.
        const workspaces = formWorkspaces.parse(data);
        const ids = new Set(workspaces.map(item => item.id.toLowerCase()));
        if (ids.size !== workspaces.length) throw new Error(connectionError);
        member = ids.has(organization_id.toLowerCase());
      } catch {
        return reply('unverified', '事業所を確認できませんでした。接続状態と事業所の選択を確認してください。接続に失敗している場合だけ再接続してください。', capabilityGuidance.workspace, true);
      }
      if (!member) {
        // Same answer for an unknown and a non-member organization.
        return reply('unavailable', '選択できる事業所に含まれていません。所属事業所を選び直してください。', capabilityGuidance.workspace);
      }
      const workspaceNote = 'Webでは選択した事業所に切り替えてから確認してください。';
      if (purpose === 'workspace') {
        return reply('available', '所属事業所として選択できます。個別機能の利用条件は別途確認が必要です。' + workspaceNote, capabilityGuidance.workspace);
      }
      if (purpose === 'business_alerts') {
        try {
          const { data, error } = await supabase.rpc('get_mcp_business_alert_status', { p_organization_id: organization_id });
          if (error || !ownAlertPreference.safeParse(data).success) throw new Error(connectionError);
        } catch {
          return reply('unverified', '本人の業務通知設定を確認できませんでした。' + workspaceNote, capabilityGuidance.business_alerts, true);
        }
        return reply('available', '本人の業務通知設定を読み取れます。通知の有効状態・配信成功や設定変更権限は保証しません。' + workspaceNote, capabilityGuidance.business_alerts);
      }
      if (purpose === 'attendance' || purpose === 'payroll' || purpose === 'own_work' || purpose === 'admin_attendance' || purpose === 'payroll_target' || purpose === 'attendance_material') {
        const specific = {
          attendance: '本人の日別勤務は read_my_work_overview、管理者の職員別勤務は admin_attendance を選んでください。',
          payroll: '本人の公開明細の日付・版は read_my_work_overview、管理者の職員・契約別給与状況は payroll_target、許可済み個別資料は attendance_material を選んでください。',
          own_work: '本人の勤務・休暇・更新状態または公開明細の日付・版の許可を別々に確認してください。給与金額・明細本文は含みません。',
          admin_attendance: '事業所オーナー用の管理者勤怠照会が対象です。対象職員・期間を指定する read_admin_attendance を使用し、管理者用照会許可を確認してください。本人用許可と別です。',
          payroll_target: '給与管理で対象職員・契約・期間を選び、read_payroll_target_status が返す対象固定の consent_url から許可を確認してください。一般の本人用許可では調べられません。',
          attendance_material: '接続先・資料ID・用途を明示した既存の get_attendance_review のみが対象です。',
        }[purpose];
        return reply('unverified', '所属は確認済みですが、指定用途・資料の照会許可と外部AI提供条件は未確認です。「勤怠・給与データの照会許可」で接続先・資料・許可の期限を確認してください。一般の勤怠・給与管理権限や全明細の参照を許可するものではありません。' + specific + workspaceNote, capabilityGuidance[purpose]);
      }
      if (purpose === 'client_assignments' || purpose === 'account_roles') {
        const detail = purpose === 'client_assignments' ? '対象利用者の担当スタッフ設定で現在の全担当・通常交通費を確認してください。' : '対象アカウントの権限変更画面で現在のロール・対象ロールの権限内容を確認してください。';
        return reply('unverified', '所属は確認済みですが、対象・権限・外部AI提供条件は未確認です。この機能では現在値をMCPから直接取得しません。' + detail + '比較が必要な場合に限り、本人が許可された比較用の情報を確認・コピーし、候補を準備できます。正式保存はWebです。' + workspaceNote, capabilityGuidance[purpose]);
      }
      return reply('unverified', '所属は確認済みですが、個別機能の設定・権限・外部AI提供条件は確認できません。案内先は権限に応じた既存画面です。必要な対象と用途を確認してください。' + workspaceNote, capabilityGuidance[purpose]);
    }));

    server.registerTool('get_business_alert_status', {
      title: '自分の業務通知設定を確認',
      description: '指定事業所における自分自身のアプリ内業務通知の設定を確認します。変更や停止は CareRecord で対象事業所に切り替えた後、プロフィール画面で本人が行います。',
      inputSchema: z.object({ organization_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('get_business_alert_status', async () => {
      const preferences = await readFormDependency(ownAlertPreference, () =>
        supabase.rpc('get_mcp_business_alert_status', { p_organization_id: args.organization_id }));
      const output = { preferences, settings_url: appOrigin ? `${appOrigin}/app/profile` : null };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('get_record_form', {
      title: 'サービス提供記録のフォームを取得',
      description: 'client_idを指定すると権限内の利用者固有の記録フォームを取得します。省略時は従来の紙資料取込用既定フォームを取得します。新規作成・正式提出はCareRecordで行います。',
      inputSchema: z.object({ organization_id: uuid, client_id: uuid.optional() }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async ({ organization_id, client_id }) => observeMcpTool('get_record_form', async () => {
      if (client_id !== undefined) {
        const output = await readClientRecordForm(client_id, appOrigin, () => supabase.rpc('get_mcp_record_form', { p_org: organization_id, p_client: client_id }));
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      }
      const workspaces = await readFormDependency(formWorkspaces, () => supabase.rpc('list_mcp_workspaces'));
      // Both IDs have been validated; UUID hex letter case doesn't change identity.
      const organizationId = organization_id.toLowerCase();
      if (!workspaces.some(item => item.id.toLowerCase() === organizationId)) {
        throw new Error('この事業所へのアクセス権がありません');
      }
      const selfStaffNames = await readFormDependency(formStaffNames, () => supabase.rpc('get_mcp_self_staff_names', {
        p_organization_id: organizationId,
      }));
      const output = {
        form: template,
        record_creation: recordEntryGuidance(appOrigin),
        self_staff_names: selfStaffNames,
        expected_inputs: template.filter((item) => item.type !== 'section').map((item) => ({
          id: item.id,
          label: item.label,
          type: item.type,
          options: (item.options ?? '').split(',').map((option) => option.trim()).filter(Boolean),
        })),
        rules: [
          '手書きのチェックと丸印だけを選択し、印刷された選択肢を推測で選ばない',
          '左端のチェックと行内の丸印を別々に判定する',
          '令和N年は2018+N年として西暦へ変換する',
          '紙面の移動(加算)はmeta.travel_time_hoursに時間単位で入れる',
          'self_staff_namesは接続した本人の名前のヒントであり、紙面に別の担当者があれば紙面を優先する',
          '特記事項は原文のみ転記し、判読不能なら空欄と警告にする',
          '読めない箇所は利用者に選択肢と自由記入で質問し、回答がなければ警告を残して送信できる',
          '送信された記録は管理者の確認待ちとなり、管理者が原本と照合して承認する',
        ],
      };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('search_people', {
      title: 'スタッフ・利用者を検索',
      description: '事業所内の権限のある候補を名前で検索します。同名など複数候補がある場合は登録日とIDを示し、利用者に選択を求めてください。推測して確定しないでください。',
      inputSchema: z.object({ organization_id: uuid, kind: z.enum(['client', 'staff']), name: z.string().trim().min(1).max(100), limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(10000).default(0) }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('search_people', async () => {
      try {
        const { data, error } = await supabase.rpc('search_mcp_people', { p_organization_id: args.organization_id, p_kind: args.kind, p_name: args.name, p_limit: args.limit, p_offset: args.offset });
        if (error) throw new Error();
        return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
      } catch {
        throw new Error('対象を検索できませんでした。CareRecordで選択事業所・対象への権限・事業所設定のAI連携（利用者・スタッフ検索）の提供条件を確認してください。接続が失敗している場合だけ再接続してください。');
      }
    }));

    server.registerTool('list_records', {
      title: '提供記録を検索',
      description: 'JSTの日付と確認済みの利用者・担当者ID、状態で権限内の記録を検索します。本文は詳細で確認します。',
      inputSchema: z.object({ organization_id: uuid, start_date: z.iso.date(), end_date: z.iso.date(), client_id: uuid.optional(), staff_id: uuid.optional(), status: z.enum(['draft', 'pending', 'approved', 'remanded']).optional(), limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(10000).default(0) }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('list_records', async () => {
      const { data, error } = await supabase.rpc('list_mcp_records', { p_organization_id: args.organization_id, p_start: args.start_date, p_end: args.end_date, p_client_id: args.client_id ?? null, p_staff_id: args.staff_id ?? null, p_status: args.status ?? null, p_limit: args.limit, p_offset: args.offset });
      if (error) throw new Error(connectionError);
      return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
    }));

    // Static view only. Its business data/actions still use the existing
    // OAuth-scoped tools; hosts without Apps keep the same tool result.
    const approvalQueueMime = 'text/html;profile=mcp-app';
    const approvalQueueMeta = { ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true } };
    server.registerResource('approval-queue-v1', approvalQueueResourceUri, {
      title: '提供記録の承認待ち',
      mimeType: approvalQueueMime,
      _meta: approvalQueueMeta,
    }, () => ({
      contents: [{ uri: approvalQueueResourceUri, mimeType: approvalQueueMime, text: approvalQueueHtml(appOrigin), _meta: approvalQueueMeta }],
    }));
    server.registerTool('list_approval_queue', {
      _meta: { ui: { resourceUri: approvalQueueResourceUri }, 'ui/resourceUri': approvalQueueResourceUri },
      title: '未承認・差戻しの記録を確認',
      description: 'JSTのサービス日で未承認・差戻しの件数と権限内の記録を参照します。状態別件数は状態フィルタにかかわらず期間全体の件数です。承認や差戻しは実行しません。',
      inputSchema: z.object({ organization_id: uuid, start_date: z.iso.date(), end_date: z.iso.date(), status: z.enum(['pending', 'remanded']).optional(), limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(10000).default(0) }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('list_approval_queue', async () => {
      const { data, error } = await supabase.rpc('list_mcp_approval_queue', { p_organization_id: args.organization_id, p_start: args.start_date, p_end: args.end_date, p_status: args.status ?? null, p_limit: args.limit, p_offset: args.offset });
      if (error) throw new Error(connectionError);
      return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
    }));

    server.registerTool('get_record', {
      title: '提供記録の詳細を取得',
      description: '確認済みの記録IDから権限内の本文・承認状態・版を取得し、状態に応じた次の操作を案内します。添付ファイルは提供しません。',
      inputSchema: z.object({ organization_id: uuid, record_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async ({ organization_id, record_id }) => observeMcpTool('get_record', async () => {
      const { data, error } = await supabase.rpc('get_mcp_record', { p_organization_id: organization_id, p_record_id: record_id });
      if (error) throw new Error(connectionError);
      const result = { record: data, workflow: recordWorkflowGuidance(data, record_id, appOrigin) };
      return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
    }));

    server.registerTool('get_record_edit_template', {
      title: '記録の変更前の内容を確認',
      description: '下書きまたは承認済み記録の変更案に必要な現在の版、全項目、担当者とサービスを取得します。利用者固有のフォームはreferences.form_schemaを参照し、未変更項目も保持してください。承認待ち・差戻しはget_recordからCareRecordの対象画面へ案内します。記録は変更しません。',
      inputSchema: z.object({ organization_id: uuid, record_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('get_record_edit_template', async () => {
      const { data, error } = await supabase.rpc('get_mcp_record_edit_template', { p_org: args.organization_id, p_report: args.record_id });
      if (error) throw new Error(connectionError);
      return { structuredContent: { template: data }, content: [{ type: 'text', text: JSON.stringify({ template: data }) }] };
    }));

    server.registerTool('prepare_master_edit', {
      title: '利用者・スタッフのマスタ変更案を作成',
      description: '利用者名、またはスタッフ名・雇用形態・勤務形態の変更案を作成します。値を推測せず本人に確認してください。CareRecord 画面で本人が変更前後を確認するまでは更新されません。',
      inputSchema: z.object({ organization_id: uuid, kind: z.enum(['client', 'staff']), target_id: uuid,
        changes: z.strictObject({ name: z.string().trim().min(1).max(100).optional(), employment_type: z.enum(['常勤', '非常勤']).optional(), work_style: z.enum(['兼務', '専従']).optional() }) }),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('prepare_master_edit', async () => {
      const { data, error } = await supabase.rpc('prepare_mcp_master_edit', { p_organization_id: args.organization_id, p_kind: args.kind, p_target_id: args.target_id, p_changes: args.changes });
      if (error || !data) throw new Error(connectionError);
      const output = { ...data, review_url: appOrigin && data.proposal_id ? `${appOrigin}/app/mcp-master-edit/${data.proposal_id}` : null };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('get_master_edit_result', {
      title: 'マスタ変更の確認結果を取得',
      description: '本人の確認待ち、変更済み、期限切れ、対象変更の状態を確認します。',
      inputSchema: z.object({ organization_id: uuid, proposal_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('get_master_edit_result', async () => {
      const { data, error } = await supabase.rpc('get_mcp_master_edit_result', { p_organization_id: args.organization_id, p_proposal: args.proposal_id });
      if (error) throw new Error(connectionError);
      return { structuredContent: { result: data }, content: [{ type: 'text', text: JSON.stringify({ result: data }) }] };
    }));

    server.registerTool('prepare_record_edit', {
      title: '記録の変更案を作成',
      description: '下書きまたは承認済みの記録だけが対象です。get_record_edit_templateで取得した現在の版と全項目を保持し、変更理由を指定します。日時・サービス・担当者の変更はchangesに指定します。画面で本人が確認するまで下書きは変更されません。承認済み記録の場合は元の記録を変更せず訂正案として保存します。',
      inputSchema: z.object({ organization_id: uuid, record_id: uuid, expected_version: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        values: z.record(z.string().max(255), z.unknown()), reason: z.string().trim().min(1).max(500),
        changes: z.strictObject({ start_at: z.iso.datetime({ offset: true }).optional(), end_at: z.iso.datetime({ offset: true }).optional(),
          actual_service_type_id: uuid.nullable().optional(), actual_staffs: z.array(z.strictObject({ staff_id: uuid, staff_role_id: uuid.nullable().optional() })).max(20).optional() }).optional() }),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('prepare_record_edit', async () => {
      if (JSON.stringify(args.values).length > 1000000) throw new Error(connectionError);
      let response;
      try { response = await supabase.rpc('prepare_mcp_record_edit', { p_org: args.organization_id, p_report: args.record_id,
        p_expected_version: args.expected_version, p_values: args.values, p_reason: args.reason, p_changes: args.changes ?? {} }); }
      catch { throw new Error('変更案の作成結果を確認できません。自動で再作成せず、CareRecordで対象の状態を確認してください。'); }
      const { data, error } = response;
      if (error || !data || !uuid.safeParse(data.proposal_id).success || data.status !== 'confirmation_required') {
        throw new Error('変更案を確認できませんでした。対象・権限・現在の版を確認し、同じ案を自動で再作成しないでください。');
      }
      const output = { ...data, review_url: editProposalReviewUrl(data, appOrigin), message: editReceiptGuidance(data) };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('get_record_edit_result', {
      title: '記録の変更案の結果を確認',
      description: '本人確認待ち、期限切れ、対象変更、下書き保存または訂正案保存の状態を確認します。',
      inputSchema: z.object({ organization_id: uuid, proposal_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('get_record_edit_result', async () => {
      const { data, error } = await supabase.rpc('get_mcp_record_edit_result', { p_org: args.organization_id, p_proposal: args.proposal_id });
      if (error) throw new Error(connectionError);
      const output = { result: data, message: editReceiptGuidance(data) };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('prepare_record_transition', {
      title: '記録の承認・差戻し案を作成',
      description: '記録IDと現在の版を指定して承認または差戻しの案を作成します。差戻しには理由が必要です。CareRecord画面で本人が確認するまで記録は変更されません。',
      inputSchema: z.object({ organization_id: uuid, record_id: uuid, expected_version: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        transition: z.enum(['approve', 'remand']), reason: z.string().trim().min(1).max(500).optional() }),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('prepare_record_transition', async () => {
      if ((args.transition === 'remand') !== Boolean(args.reason)) throw new Error('差戻しには理由を指定し、承認には理由を指定しないでください');
      const { data, error } = await supabase.rpc('prepare_mcp_report_transition', { p_org: args.organization_id, p_report: args.record_id,
        p_expected_version: args.expected_version, p_transition: args.transition, p_reason: args.reason ?? null });
      if (error || !data) throw new Error(connectionError);
      const output = { ...data, review_url: appOrigin && data.proposal_id ? `${appOrigin}/app/mcp-record-transition/${data.proposal_id}` : null };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('get_record_transition_result', {
      title: '記録の承認・差戻し案の結果を確認',
      description: '本人確認待ち、期限切れ、対象変更、承認または差戻しの状態を確認します。',
      inputSchema: z.object({ organization_id: uuid, proposal_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('get_record_transition_result', async () => {
      const { data, error } = await supabase.rpc('get_mcp_report_transition_result', { p_org: args.organization_id, p_proposal: args.proposal_id });
      if (error) throw new Error(connectionError);
      return { structuredContent: { result: data }, content: [{ type: 'text', text: JSON.stringify({ result: data }) }] };
    }));

    server.registerTool('prepare_record_transition_batch', {
      title: '複数記録の承認・差戻し案を作成',
      description: '確認済みの記録IDと各版を最大20件指定します。本人が画面で確認するまで変更せず、1件でも問題があれば全件を処理しません。',
      inputSchema: z.object({ organization_id: uuid, records: z.array(z.object({ record_id: uuid, expected_version: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) })).min(1).max(20),
        transition: z.enum(['approve','remand']), reason: z.string().trim().min(1).max(500).optional() }),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('prepare_record_transition_batch', async () => {
      if ((args.transition === 'remand') !== Boolean(args.reason)) throw new Error('差戻しには理由を指定し、承認には理由を指定しないでください');
      const { data, error } = await supabase.rpc('prepare_mcp_report_transition_batch', { p_org: args.organization_id, p_records: args.records, p_transition: args.transition, p_reason: args.reason ?? null });
      if (error || !data) throw new Error(connectionError);
      const output = { ...data, review_url: appOrigin && data.batch_id ? `${appOrigin}/app/mcp-record-transition-batch/${data.batch_id}` : null };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));
    server.registerTool('get_record_transition_batch_result', {
      title: '複数記録の承認・差戻し案の結果を確認',
      description: '本人確認待ち、期限切れ、対象変更または全件の処理結果を確認します。',
      inputSchema: z.object({ organization_id: uuid, batch_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('get_record_transition_batch_result', async () => {
      const { data, error } = await supabase.rpc('get_mcp_report_transition_batch_result', { p_org: args.organization_id, p_batch: args.batch_id });
      if (error) throw new Error(connectionError);
      return { structuredContent: { result: data }, content: [{ type: 'text', text: JSON.stringify({ result: data }) }] };
    }));

    server.registerTool('check_record_quality', {
      title: '提供記録の入力・予定差を確認',
      description: '権限のある記録の必須項目と日時を確認し、閲覧可能なシフトとの違いを要確認として返します。記録は変更しません。',
      inputSchema: z.object({ organization_id: uuid, record_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async ({ organization_id, record_id }) => observeMcpTool('check_record_quality', async () => {
      const { data, error } = await supabase.rpc('get_mcp_record_quality_source', { p_organization_id: organization_id, p_record_id: record_id });
      if (error) throw new Error(connectionError);
      const result = { check: data ? checkRecordQuality(data, template) : null };
      return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
    }));

    server.registerTool('propose_shift_create', {
      _meta: {ui: {resourceUri:shiftAppResourceUri}, 'ui/resourceUri':shiftAppResourceUri},
      title: 'シフト作成内容を確認',
      description: '確認済みの利用者・スタッフIDと日時から確認待ちの案を作成します。CareRecord画面で本人が確認するまでシフトは登録されません。',
      inputSchema: z.object({ organization_id: uuid, client_id: uuid, staff_id: uuid, start_at: z.iso.datetime({ offset: true }), end_at: z.iso.datetime({ offset: true }) }),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('propose_shift_create', async () => {
      const { data, error } = await supabase.rpc('propose_mcp_shift_create', { p_organization_id: args.organization_id, p_client_id: args.client_id, p_staff_id: args.staff_id, p_start: args.start_at, p_end: args.end_at });
      if (error) throw new Error(connectionError);
      const output = { ...data, review_url: appOrigin && data?.proposal_id ? `${appOrigin}/app/mcp-shift-confirmation/${data.proposal_id}` : null };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('propose_shift_create_segments', {
      _meta:{ui:{resourceUri:shiftAppResourceUri},'ui/resourceUri':shiftAppResourceUri},
      title:'複数区間のシフト作成案を確認',
      description:'利用者、開始終了日時、確認済みの全区間、役割とスタッフを指定して本人確認用の案を作ります。正規Webで本人が確認するまでシフトは登録されません。',
      inputSchema:z.object({organization_id:uuid,client_id:uuid,start_at:z.iso.datetime({offset:true}),end_at:z.iso.datetime({offset:true}),
        segments:z.array(z.strictObject({start_at:z.iso.datetime({offset:true}),end_at:z.iso.datetime({offset:true}),service_type_id:uuid.nullable().optional(),staffs:z.array(z.strictObject({staff_id:uuid,staff_role_id:uuid.nullable().optional()})).min(1).max(20)})).min(1).max(32)}),
      annotations:{readOnlyHint:false,openWorldHint:false,destructiveHint:false},
    },async args=>observeMcpTool('propose_shift_create_segments',async()=>{
      const {data,error}=await supabase.rpc('propose_mcp_shift_create_segments',{p_organization_id:args.organization_id,p_client_id:args.client_id,p_start:args.start_at,p_end:args.end_at,p_segments:args.segments});
      if(error||!data)throw new Error(connectionError);
      const output={...data,review_url:appOrigin&&data.proposal_id?`${appOrigin}/app/mcp-shift-confirmation/${data.proposal_id}`:null};
      return {structuredContent:output,content:[{type:'text',text:JSON.stringify(output)}]};
    }));
    server.registerTool('get_shift_create_result', {
      title: 'シフト作成結果を確認',
      description: '確認待ちの案について、本人による確認後の作成結果とGoogle同期状態を取得します。',
      inputSchema: z.object({ organization_id: uuid, proposal_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('get_shift_create_result', async () => {
      const { data, error } = await supabase.rpc('get_mcp_shift_create_result', { p_organization_id: args.organization_id, p_proposal_id: args.proposal_id });
      if (error) throw new Error(connectionError);
      return { structuredContent: { result: data }, content: [{ type: 'text', text: JSON.stringify({ result: data }) }] };
    }));

    server.registerTool('review_billing_records', {
      title: '請求前の記録を確認',
      description: '指定期間の権限内の記録について、入力不備、予定との差、承認状態を要確認として一覧します。記録や請求は変更しません。記録のない予定はこの一覧には含まれません。',
      inputSchema: z.object({ organization_id: uuid, start_date: z.iso.date(), end_date: z.iso.date(), limit: z.number().int().min(1).max(20).default(20), offset: z.number().int().min(0).max(10000).default(0) }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('review_billing_records', async () => {
      const { data, error } = await supabase.rpc('list_mcp_records', { p_organization_id: args.organization_id, p_start: args.start_date, p_end: args.end_date, p_limit: args.limit, p_offset: args.offset });
      if (error || !data) throw new Error(connectionError);
      const result = await reviewBillingRecords(data, async (id) => {
        const { data: source, error: sourceError } = await supabase.rpc('get_mcp_record_quality_source', { p_organization_id: args.organization_id, p_record_id: id });
        if (sourceError) throw new Error(connectionError);
        return source;
      }, template);
      return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
    }));

    const statisticsMime = 'text/html;profile=mcp-app';
    const statisticsMeta = { ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true } };
    server.registerResource('monthly-statistics-v1', statisticsResourceUri, {
      title: '月次の運営集計', mimeType: statisticsMime, _meta: statisticsMeta,
    }, () => ({ contents: [{ uri: statisticsResourceUri, mimeType: statisticsMime, text: statisticsHtml(appOrigin), _meta: statisticsMeta }] }));
    server.registerTool('get_monthly_statistics', {
      _meta: { ui: { resourceUri: statisticsResourceUri }, 'ui/resourceUri': statisticsResourceUri },
      title: '月次の運営集計を確認',
      description: 'JST の月を指定し、統計画面と同じ担当者別・利用者別の合計を返します。担当者別は複数担当をそれぞれ加算し内勤を含みます。氏名や明細は返しません。帳票管理と事業所全体の記録・シフト閲覧、および各機能の設定が必要です。',
      inputSchema: z.object({ organization_id: uuid, month: z.string().regex(/^(19\d{2}|20\d{2}|2100)-(0[1-9]|1[0-2])$/) }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async ({ organization_id, month }) => observeMcpTool('get_monthly_statistics', async () => {
      const { data, error } = await supabase.rpc('get_mcp_kpi_source', { p_organization_id: organization_id, p_month: month });
      if (error) throw new Error(connectionError);
      const parsed = kpiSource.safeParse(data);
      if (!parsed.success) throw new Error(connectionError);
      let summary;
      try { summary = summarizeKpiSource(month, parsed.data); } catch { throw new Error(connectionError); }
      if ([...Object.values(summary.byStaff), ...Object.values(summary.byClient)].some(value => !Number.isFinite(value))) throw new Error(connectionError);
      const output = { ...summary, organization_id, web_views: statisticsHandoff(appOrigin, organization_id, month),
        message: '参考統計です。勤怠・給与確定や正式CSVではありません。明細とCSVは同じ事業所・対象月の正規Web画面で最新値を確認してください。' };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('list_billing_unrecorded_shifts', {
      title: '記録の対応が未確認の予定を一覧',
      description: '指定期間の予定のうち、記録の紐付けがないものや記録のない区間を要確認として返します。事業所全体の記録閲覧権限とシフト閲覧が必要です。分割記録や紐付け方法を確認し、記録漏れや請求可否を断定しないでください。',
      inputSchema: z.object({ organization_id: uuid, start_date: z.iso.date(), end_date: z.iso.date(), limit: z.number().int().min(1).max(20).default(20), offset: z.number().int().min(0).max(10000).default(0) }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('list_billing_unrecorded_shifts', async () => {
      const { data, error } = await supabase.rpc('list_mcp_unrecorded_shifts', { p_organization_id: args.organization_id, p_start: args.start_date, p_end: args.end_date, p_limit: args.limit, p_offset: args.offset });
      if (error) throw new Error(connectionError);
      return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
    }));

    server.registerTool('prepare_shift_cancel', {
      _meta: {ui: {resourceUri:shiftAppResourceUri}, 'ui/resourceUri':shiftAppResourceUri},
      title: 'シフト取消・復元・論理削除の確認案を作成',
      description: '指定されたシフトの取消、取消済みからの復元または論理削除の案を作ります。削除済みは復元できません。本人が CareRecord の画面で内容を確認するまで実行されません。操作は本人に確認し推測しないでください。関連記録は保持されます。',
      inputSchema: z.object({ organization_id: uuid, shift_id: uuid, operation: z.enum(['cancel', 'soft_delete','restore']), reason: z.string().max(500) }),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('prepare_shift_cancel', async () => {
      const { data, error } = await supabase.rpc('prepare_mcp_shift_cancel', { p_organization_id: args.organization_id, p_shift_id: args.shift_id, p_operation: args.operation, p_reason: args.reason });
      if (error || !data) throw new Error(connectionError);
      const output = { ...data, review_url: appOrigin && data.proposal_id ? `${appOrigin}/app/mcp-shift-cancel/${data.proposal_id}` : null };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('get_shift_cancel_result', {
      title: 'シフト取消・復元・削除の確認結果を取得',
      description: '本人の確認待ち、実行済み、期限切れ、対象変更と Google 同期の状態を確認します。',
      inputSchema: z.object({ organization_id: uuid, proposal_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('get_shift_cancel_result', async () => {
      const { data, error } = await supabase.rpc('get_mcp_shift_cancel_result', { p_organization_id: args.organization_id, p_proposal_id: args.proposal_id });
      if (error) throw new Error(connectionError);
      return { structuredContent: { result: data }, content: [{ type: 'text', text: JSON.stringify({ result: data }) }] };
    }));

    server.registerTool('get_shift_update_template', {
      title: '変更前のシフト区間を確認',
      description: '変更前の全区間、担当者、担当役割とサービスを取得します。draft_segments を基に確認した変更後の全区間を案に含め、元パターンとの関連が解除されることを伝えてください。区間がない場合は内容を本人に確認してください。',
      inputSchema: z.object({ organization_id: uuid, shift_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('get_shift_update_template', async () => {
      const { data, error } = await supabase.rpc('get_mcp_shift_update_template', { p_organization_id: args.organization_id, p_shift_id: args.shift_id });
      if (error) throw new Error(connectionError);
      return { structuredContent: { template: data }, content: [{ type: 'text', text: JSON.stringify({ template: data }) }] };
    }));

    server.registerTool('prepare_shift_update', {
      _meta: {ui: {resourceUri:shiftAppResourceUri}, 'ui/resourceUri':shiftAppResourceUri},
      title: 'シフト変更の確認案を作成',
      description: '変更後の全サービス区間と担当者を指定し、本人が CareRecord 画面で確認する案を作成します。区間を省略すると保持されません。確認までシフトは変更されません。',
      inputSchema: z.object({ organization_id: uuid, shift_id: uuid,
        start_at: z.iso.datetime({ offset: true }), end_at: z.iso.datetime({ offset: true }),
        segments: z.array(z.strictObject({ start_at: z.iso.datetime({ offset: true }), end_at: z.iso.datetime({ offset: true }),
          service_type_id: uuid.nullable().optional(), staffs: z.array(z.strictObject({ staff_id: uuid, staff_role_id: uuid.nullable().optional() })).min(1).max(20) })).min(1).max(32) }),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('prepare_shift_update', async () => {
      const { data, error } = await supabase.rpc('prepare_mcp_shift_update', { p_organization_id: args.organization_id, p_shift_id: args.shift_id, p_start: args.start_at, p_end: args.end_at, p_segments: args.segments });
      if (error || !data) throw new Error(connectionError);
      const output = { ...data, review_url: appOrigin && data.proposal_id ? `${appOrigin}/app/mcp-shift-update/${data.proposal_id}` : null };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('prepare_shift_updates_batch', {
      _meta: {ui: {resourceUri:shiftAppResourceUri}, 'ui/resourceUri':shiftAppResourceUri},
      title: '複数シフトの変更案をまとめて確認',
      description: '確認済みの変更後区間を最大10件まとめて案にします。各案の空き・競合を事前に確認してください。CareRecord の画面で本人が選んだ案だけ確定し、確定時にも競合を再確認します。',
      inputSchema: z.object({ organization_id: uuid, items: z.array(z.strictObject({ shift_id: uuid,
        start_at: z.iso.datetime({ offset: true }), end_at: z.iso.datetime({ offset: true }),
        segments: z.array(z.strictObject({ start_at: z.iso.datetime({ offset: true }), end_at: z.iso.datetime({ offset: true }),
          service_type_id: uuid.nullable().optional(), staffs: z.array(z.strictObject({ staff_id: uuid, staff_role_id: uuid.nullable().optional() })).min(1).max(20) })).min(1).max(32) })).min(1).max(10) }),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('prepare_shift_updates_batch', async () => {
      const { data, error } = await supabase.rpc('prepare_mcp_shift_update_batch', { p_organization_id: args.organization_id, p_items: args.items });
      if (error || !data) throw new Error(connectionError);
      const output = { ...data, review_url: appOrigin && data.batch_id ? `${appOrigin}/app/mcp-shift-update-batch/${data.batch_id}` : null };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('get_shift_update_batch_result', {
      title:'複数シフトの個別変更結果を取得',
      description:'指定した本人の一括変更案の個別確認結果を取得します。未選択・未確認・試行失敗・現在の結果を区別します。',
      inputSchema:z.object({organization_id:uuid,batch_id:uuid}),
      annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false},
    },async args=>observeMcpTool('get_shift_update_batch_result',async()=>{
      const {data,error}=await supabase.rpc('get_mcp_shift_update_batch_result',{p_organization_id:args.organization_id,p_batch_id:args.batch_id});
      if(error)throw new Error(connectionError);
      return {structuredContent:{result:data},content:[{type:'text',text:JSON.stringify({result:data})}]};
    }));
    server.registerTool('get_shift_update_result', {
      title: 'シフト変更の確認結果を取得',
      description: '本人の確認待ち、変更済み、期限切れ、対象変更と Google 同期の状態を確認します。',
      inputSchema: z.object({ organization_id: uuid, proposal_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('get_shift_update_result', async () => {
      const { data, error } = await supabase.rpc('get_mcp_shift_update_result', { p_organization_id: args.organization_id, p_proposal_id: args.proposal_id });
      if (error) throw new Error(connectionError);
      return { structuredContent: { result: data }, content: [{ type: 'text', text: JSON.stringify({ result: data }) }] };
    }));

    server.registerTool('propose_shift_change', {
      title: 'シフト変更案を確認',
      description: '確認済みシフトとスタッフのID、変更案の日時を指定して重複と担当登録を確認します。1人の案であり他の担当者や区間への影響は要確認です。変更は実行しません。',
      inputSchema: z.object({ organization_id: uuid, shift_id: uuid, staff_id: uuid, start_at: z.iso.datetime({ offset: true }), end_at: z.iso.datetime({ offset: true }) }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('propose_shift_change', async () => {
      assertShiftReadWindow(args.start_at, args.end_at);
      const data = await readShiftToolResult(shiftProposalResult, () => supabase.rpc('propose_mcp_shift_change', {
        p_organization_id: args.organization_id, p_shift_id: args.shift_id, p_staff_id: args.staff_id,
        p_start: args.start_at, p_end: args.end_at,
      }));
      if (data !== null) {
        const shiftId = args.shift_id.toLowerCase();
        if (data.shift_id.toLowerCase() !== shiftId || data.before.id.toLowerCase() !== shiftId ||
            data.before.organization_id.toLowerCase() !== args.organization_id.toLowerCase() ||
            data.proposal.staff_id.toLowerCase() !== args.staff_id.toLowerCase() ||
            (data.status === 'overlap') !== data.overlap) throw new Error(connectionError);
      }
      return { structuredContent: { proposal: data }, content: [{ type: 'text', text: JSON.stringify({ proposal: data }) }] };
    }));

    server.registerTool('list_staff_availability', {
      title: 'スタッフの割当候補を確認',
      description: '指定時間のシフト重複と利用者の担当登録を確認します。勤務予定、移動時間、資格などは要確認です。割当は変更しません。日時はタイムゾーン付きで指定します。',
      inputSchema: z.object({ organization_id: uuid, start_at: z.iso.datetime({ offset: true }), end_at: z.iso.datetime({ offset: true }), client_id: uuid.optional(), limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(10000).default(0) }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('list_staff_availability', async () => {
      assertShiftReadWindow(args.start_at, args.end_at);
      const data = await readShiftToolResult(staffAvailabilityResult, () => supabase.rpc('list_mcp_staff_availability', {
        p_organization_id: args.organization_id, p_start: args.start_at, p_end: args.end_at, p_client_id: args.client_id ?? null,
        p_limit: args.limit, p_offset: args.offset,
      }));
      const candidates = data.candidates;
      if (data.limit !== args.limit || data.offset !== args.offset || candidates.length > args.limit ||
          (data.has_more && candidates.length !== args.limit) ||
          new Set(candidates.map(candidate => candidate.staff_id.toLowerCase())).size !== candidates.length ||
          candidates.some(candidate => (candidate.status === 'overlap') !== candidate.overlap ||
            (candidate.assigned_to_client === null) !== (args.client_id === undefined))) {
        throw new Error(connectionError);
      }
      return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
    }));

    server.registerTool('list_shifts', {
      _meta: {ui: {resourceUri:shiftAppResourceUri}, 'ui/resourceUri':shiftAppResourceUri},
      title: 'シフトを検索',
      description: '事業所のシフトをJSTの期間で検索します。氏名ではなく確認済みのIDで絞り込んでください。DBが正本であり、Google同期状況は別です。',
      inputSchema: z.object({
        organization_id: uuid, start_date: z.iso.date(), end_date: z.iso.date(),
        client_id: uuid.optional(), staff_id: uuid.optional(), unassigned: z.boolean().default(false),
        sync_status: z.enum(['synced', 'pending_upsert', 'pending_delete', 'failed']).optional(),
        limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(10000).default(0),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('list_shifts', async () => {
      const { data: enabled, error: checkError } = await supabase.rpc('check_mcp_shift_read', { p_organization_id: args.organization_id });
      if (checkError || enabled !== true) throw new Error(connectionError);
      if (args.unassigned && args.staff_id) {
        throw new Error('未割当のシフトを検索する場合は、スタッフIDを指定しないでください。');
      }
      const data = await readShiftToolResult(shiftSearchPage, () => supabase.rpc('list_mcp_shifts', {
        p_organization_id: args.organization_id, p_start: args.start_date, p_end: args.end_date,
        p_client_id: args.client_id ?? null, p_staff_id: args.staff_id ?? null, p_unassigned: args.unassigned,
        p_sync_status: args.sync_status ?? null, p_limit: args.limit, p_offset: args.offset,
      }));
      // The existing RPC echoes the requested page and drops a single look-ahead row.
      const rowCount = data.shifts.length;
      if (data.limit !== args.limit || data.offset !== args.offset ||
          rowCount > args.limit || (data.has_more && rowCount !== args.limit)) {
        throw new Error(connectionError);
      }
      return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
    }));

    server.registerTool('get_shift', {
      title: 'シフトの詳細を取得',
      description: '確認済みのシフトIDから権限内の詳細を取得します。見つからない場合は別の対象を推測しないでください。',
      inputSchema: z.object({ organization_id: uuid, shift_id: uuid }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async ({ organization_id, shift_id }) => observeMcpTool('get_shift', async () => {
      await readShiftToolResult(z.literal(true), () =>
        supabase.rpc('check_mcp_shift_read', { p_organization_id: organization_id }));
      const data = await readShiftToolResult(shiftDetail, () =>
        supabase.rpc('get_mcp_shift', { p_organization_id: organization_id, p_shift_id: shift_id }));
      if (data !== null && (data.id.toLowerCase() !== shift_id.toLowerCase() ||
          data.organization_id.toLowerCase() !== organization_id.toLowerCase())) throw new Error(connectionError);
      const result = { shift: data };
      return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
    }));

    server.registerTool('find_import_shift_candidates', {
      title: '読み取り記録と照合するシフト候補を検索',
      description: '確認済みの利用者IDと開始・終了時刻で、閲覧できるシフトの重なりを調べます。候補が1件でも自動選択・紐付けは行いません。この結果は候補送信の許可ではありません。担当制のAI候補送信は未対応です。本人が対象を選んで正規Webで通常入力できます。',
      inputSchema: z.object({ organization_id: uuid, client_id: uuid, start_at: z.iso.datetime({ offset: true }), end_at: z.iso.datetime({ offset: true }),
        offset: z.number().int().min(0).max(10000).default(0) }),
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('find_import_shift_candidates', async () => {
      const start = parseImportShiftInstant(args.start_at), end = parseImportShiftInstant(args.end_at);
      if (!start || !end || !isImportShiftWindow(start, end)) throw new Error('開始・終了時刻を確認してください');
      const limit = 100;
      // This read RPC verifies current MCP shift access in the database. Its
      // results are matching hints, not authorization to submit a candidate.
      const data = await readShiftToolResult(importShiftReadPage, () => supabase.rpc('list_mcp_shifts', {
        p_organization_id: args.organization_id, p_start: japanBusinessDate(start.wholeSecondMs), p_end: japanBusinessDate(end.wholeSecondMs),
        p_client_id: args.client_id, p_staff_id: null, p_unassigned: false, p_sync_status: null,
        p_limit: limit, p_offset: args.offset,
      }));
      const organizationId = args.organization_id.toLowerCase();
      const clientId = args.client_id.toLowerCase();
      const shiftIds = new Set<string>();
      if (data.limit !== limit || data.offset !== args.offset ||
          (data.has_more && data.shifts.length !== limit)) throw new Error(connectionError);
      for (const row of data.shifts) {
        const id = row.id.toLowerCase();
        // Don't emit a partial candidate list as though the read were complete.
        if (row.organization_id.toLowerCase() !== organizationId || row.client_id.toLowerCase() !== clientId ||
            shiftIds.has(id)) {
          throw new Error(connectionError);
        }
        shiftIds.add(id);
      }
      const candidates = matchImportShifts(data.shifts, start, end);
      if (candidates === null) throw new Error(connectionError);
      const nextOffset = data.has_more && args.offset + 100 <= 10000 ? args.offset + 100 : null;
      const output = { candidates: candidates.map(candidate => ({
          ...candidate, normal_record_url: normalImportRecordUrl(appOrigin, args.client_id, candidate),
        })), has_more: data.has_more, next_offset: nextOffset,
        submission_authorization: 'unverified',
        message: importShiftReadGuidance(candidates.length, data.has_more, nextOffset) };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerResource('candidate-review-v1', candidateReviewResourceUri, {
      title: 'AI取込候補の確認', mimeType: 'text/html;profile=mcp-app', _meta: {ui:{csp:{connectDomains:[],resourceDomains:[]},prefersBorder:true}},
    }, () => ({contents:[{uri:candidateReviewResourceUri,mimeType:'text/html;profile=mcp-app',text:candidateReviewHtml(appOrigin),_meta:{ui:{csp:{connectDomains:[],resourceDomains:[]},prefersBorder:true}}}]}));
    server.registerTool('review_import_candidates', {
      _meta:{ui:{resourceUri:candidateReviewResourceUri},'ui/resourceUri':candidateReviewResourceUri},
      title: 'AI取込候補を再確認',
      description: '許可済み事業所の確認待ち候補一覧、または確認済み候補IDの詳細・正式作成結果を確認します。担当制や未確認事業所では利用できません。候補は正式記録ではありません。管理者本人が正規Web画面で原本と照合して承認します。',
      inputSchema: importReviewInputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    }, async (args) => observeMcpTool('review_import_candidates', async () => {
      if (args.candidate_id && args.offset !== 0) throw new Error('候補IDの指定時は先頭から確認してください');
      const { data, error } = await supabase.rpc('review_mcp_import_candidates', {
        p_organization_id: args.organization_id, p_candidate_id: args.candidate_id ?? null,
        p_limit: args.limit, p_offset: args.offset,
      });
      if (error || !data) throw new Error(connectionError);
      let output;
      try { output = validateImportReviewResult(data, args, appOrigin); }
      catch { throw new Error(connectionError); }
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    const receiptMime = 'text/html;profile=mcp-app';
    const receiptMeta = { ui: { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true } };
    server.registerResource('import-receipt-v1', importReceiptResourceUri, {
      title: 'AI取込の受付結果', mimeType: receiptMime, _meta: receiptMeta,
    }, () => ({
      contents: [{ uri: importReceiptResourceUri, mimeType: receiptMime, text: importReceiptHtml(appOrigin), _meta: receiptMeta }],
    }));
    server.registerTool('submit_record_candidates_batch', {
      _meta: { ui: { resourceUri: importReceiptResourceUri }, 'ui/resourceUri': importReceiptResourceUri },
      title: '複数のAI読み取り記録を送信',
      description: '最大10件の読み取り結果を候補として送信します。各request_idは再試行時も維持してください。不明点と重複候補は利用者に確認し、明示的な指示がある場合だけ送信を続けます。記録の承認は行いません。',
      inputSchema: z.object({ organization_id: uuid, items: z.array(z.object({ request_id: uuid, source_file_name: shortText.optional(), record: z.unknown().describe('単件送信と同じmeta・values・confidence・warningsを持つ読み取り結果'),
        send_anyway: z.boolean().default(false), allow_duplicate: z.boolean().default(false) })).min(1).max(10) }),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    }, async ({ organization_id, items }) => observeMcpTool('submit_record_candidates_batch', async () => {
      if (new Set(items.map(item => item.request_id)).size !== items.length) throw new Error('各候補に異なるrequest_idを指定してください');
      await requireImportWorkspace(organization_id, () => supabase.rpc('list_mcp_workspaces'));
      const validated = items.map(item => { const record = recordInput.safeParse(item.record); return { ...item, record: record.success ? record.data : null }; });
      const { results, pending } = prepareImportBatch(validated, template);
      if (pending.length) {
        const { data, error } = await supabase.rpc('submit_mcp_batch_candidates', { p_organization_id: organization_id,
          p_items: pending.map(item => ({ request_id: item.request_id, source_file_name: item.source_file_name, payload: item.payload, allow_duplicate: item.allow_duplicate })) });
        if (error || !data) throw new Error(connectionError);
        try { mergeImportBatchResults(results, pending, data.items); }
        catch { throw new Error(connectionError); }
      }
      const output = { items: results, review_url: appOrigin ? `${appOrigin}/app/ai-candidates` : null,
        message: '送信済みの候補は管理者が原本と照合します。質問や重複を確認し、再試行時は同じrequest_idを使ってください。' };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    }));

    server.registerTool('submit_record_candidate', {
      _meta: { ui: { resourceUri: importReceiptResourceUri }, 'ui/resourceUri': importReceiptResourceUri },
      title: 'AI読み取り記録を管理者へ送信',
      description: '紙/PDFの読み取り結果を管理者の確認待ちへ送信します。不明な項目は推測せずnullまたは省略し、warningsに記載してください。質問が返った場合は選択肢と自由記入で利用者に尋ね、回答を反映して再実行してください。利用者がこのまま送信を望む場合のみsend_anyway=trueを指定します。',
      inputSchema: z.object({
        organization_id: uuid,
        source_file_name: shortText.optional(),
        record: recordInput,
        send_anyway: z.boolean().default(false),
      }),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    }, async ({ organization_id, source_file_name, record, send_anyway }) => observeMcpTool('submit_record_candidate', async () => {
      const { payload, questions } = prepareImportCandidate(record, template);
      if (questions.length > 0 && !send_anyway) {
        await requireImportWorkspace(organization_id, () => supabase.rpc('list_mcp_workspaces'));
        const result = {
          status: 'needs_clarification',
          questions,
          message: '読めなかった箇所を利用者に確認してください。各質問は選択肢と自由記入を受け付けます。「このまま送信」も選べます。',
        };
        return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
      }
      if (JSON.stringify(payload).length > 100000) throw new Error('読み取り結果が大きすぎます');
      let candidateId: string | undefined;
      try {
        const { data, error } = await supabase.rpc('submit_mcp_candidate', {
          p_organization_id: organization_id,
          p_source_file_name: source_file_name ?? '',
          p_payload: payload,
        });
        if (error === null) candidateId = uuid.safeParse(data).data;
      } catch {
        // Transport can fail after the insert. Do not repeat this non-idempotent write.
      }
      if (candidateId === undefined) {
        throw new Error('送信結果を確認できませんでした。再送信する前に、CareRecordの「自分の履歴」で送信済みか確認してください。');
      }
      const result = {
        candidate_id: candidateId,
        status: 'submitted',
        review_url: appOrigin ? `${appOrigin}/app/ai-candidates` : null,
        message: 'AI読み取り記録を送信しました。管理者の確認待ちです。',
      };
      return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] };
    }));

    return server;
  });
  return handler.fetch(request);
})));
