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
    if (!Number.isInteger(days) || days<1 || days>62 || closingDay!==x.closing_month) {
      ctx.addIssue({code:'custom', message:'締め月と給与期間が一致しません。'});
    }
  }
  if (x.statement_id && !hasPeriod) ctx.addIssue({code:'custom',message:'明細の確認には職員・契約・期間が必要です。'});
});
type Input = z.output<typeof payrollWorkflowSelector>;

export function payrollWorkflowUrl(input:Input,appOrigin?:string):string|null {
  const parsed=payrollWorkflowSelector.safeParse(input);
  if(!parsed.success)return null;
  const args=parsed.data;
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
  return web_url;
}
