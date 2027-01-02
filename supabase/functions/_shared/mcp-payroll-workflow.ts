import { z } from 'npm:zod@^4.3.6';

const day = z.iso.date();
const month = z.string().regex(/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/);
export const payrollWorkflowSelector = z.strictObject({
  organization_id: z.uuid(),
  closing_month: month,
  staff_id: z.uuid().optional(),
  contract_id: z.uuid().optional(),
  period_start: day.optional(),
  period_end: day.optional(),
  statement_id: z.uuid().optional(),
  operation: z.enum(['overview', 'conditions', 'materials', 'review', 'finalize', 'release', 'csv_issue', 'csv_retrieve', 'correction']),
}).superRefine((x, ctx) => {
  const hasPeriod = !!(x.contract_id || x.period_start || x.period_end);
  if (hasPeriod) {
    if (!x.staff_id || !x.contract_id || !x.period_start || !x.period_end) {
      ctx.addIssue({code:'custom', message:'職員・契約・開始日・終了日をすべて指定してください。'});
      return;
    }
    const days = (Date.parse(x.period_end)-Date.parse(x.period_start))/86_400_000;
    const closingDay = new Date(Date.parse(x.period_end)-86_400_000).toISOString().slice(0,7);
    if (!Number.isInteger(days) || days<1 || days>31 || closingDay!==x.closing_month) {
      ctx.addIssue({code:'custom', message:'締め月と給与期間が一致しません。'});
    }
  }
  if (x.statement_id && !hasPeriod) ctx.addIssue({code:'custom',message:'明細の確認には職員・契約・期間が必要です。'});
});
type Input = z.output<typeof payrollWorkflowSelector>;

const instructions: Record<Input['operation'], string> = {
  overview: '給与確定状況と残作業を確認してください。',
  conditions: '職員の給与条件と適用期間を確認してください。既存契約の変更はWebで本人が確認して保存します。',
  materials: '勤務期間・締め状態・算定根拠を確認し、不足する根拠のみをWebで入力してください。再計算は正規処理に従います。',
  review: '対象期間・正式計算結果・内訳・訂正履歴をWebで確認してください。',
  finalize: '計算確認済みの対象・確定版をWebで確認し、確定は本人が明示操作してください。',
  release: '確定済みの対象・版・本人公開状態をWebで確認してください。支給済みとは異なります。',
  csv_issue: '新規CSV発行は既発行版の取得とは別です。確定対象と版をWebで確認してください。',
  csv_retrieve: '既発行CSVは発行履歴から該当版を取得してください。再発行は行いません。',
  correction: '原本と既存の確定・公開履歴を確認し、正規の訂正・再確認の経路を使用してください。確定結果の上書きは行いません。',
};
const workspaceRows = z.array(z.object({id:z.guid(),name:z.string()}));
export async function guidePayrollWorkflow(input: Input, readMembership: () => PromiseLike<{data:unknown;error:unknown}>, appOrigin?: string) {
  const unavailable = {state:'unavailable',web_url:null,formal_write_supported:false,
    message:'対象事業所を確認できません。CareRecordの接続先を確認してください。'} as const;
  try {
    const args = payrollWorkflowSelector.parse(input);
    const {data,error} = await readMembership();
    const memberships = workspaceRows.parse(data);
    const ids = new Set(memberships.map(r=>r.id.toLowerCase()));
    if(error || ids.size!==memberships.length || !ids.has(args.organization_id.toLowerCase())) return unavailable;
    let web_url: string | null = null;
    try {
      const origin = new URL(appOrigin ?? '');
      if(origin.protocol==='https:' && !origin.username && !origin.password && origin.pathname==='/' && !origin.search && !origin.hash) {
        // Match the existing Web payrollLocation/payrollReturnQuery contract.
        // Every selector is only navigation; Web independently re-reads and
        // checks current membership, target, period, permissions and version.
        const staff=args.staff_id?.toLowerCase();
        const contract=args.contract_id?.toLowerCase();
        const query = new URLSearchParams({payrollMonth:args.closing_month,payrollStaff:staff??'all',payrollPage:'1',month:args.closing_month});
        if(staff) query.set('staff',staff);
        if(staff && contract && args.period_start && args.period_end) {
          query.set('payrollPeriod',args.period_start+'_'+args.period_end);
          query.set('payrollRow',[staff,contract,args.period_start,args.period_end].join('/'));
          if(args.statement_id) query.set('payrollStatement',args.statement_id.toLowerCase());
        }
        const isSettings=args.operation==='conditions';
        if(isSettings && contract) query.set('contract',contract);
        web_url = new URL((isSettings?'/app/attendance-v2/settings/payroll':'/app/attendance-v2/payroll')+'?'+query.toString(),origin).href;
      }
    } catch { /* No link if deployment origin is invalid. */ }
    return {
      state:'web_only', web_url, formal_write_supported:false, payroll_data_read:false,
      operation:args.operation, message:instructions[args.operation]+' 所属のみ確認済みです。Webで同じ事業所へ切り替え、対象・権限・最新状態を確認してください。計算・確認・確定・公開・出力の結果は取得していません。',
    } as const;
  }catch{return unavailable;}
}
