import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import type { WorkDay, WorkEvent, WorkStaff } from '@/features/attendance/work/contract';
import { DayDetails } from './DayDetails';

const id = (n:number) => '38800000-0000-4000-8000-'+String(n).padStart(12,'0');
const pin = 'f'.repeat(64);
const staff:WorkStaff = {id:id(1),name:'合成職員',mine:false,group:'',manage:true,review:true,
  from:null,until:null,days:[],period:null,punch:null,limits:[]};
const ready:WorkDay = {workDate:'2027-01-15',status:'ready',reason:null,workedSeconds:7200,
  plans:[[32400,39600]],intervals:[[32400,39600]],history:[],sources:[],lots:[],pending:[],pin};

const meta = {
  title:'Attendance/DayDetails',component:DayDetails,
  args:{day:ready,staff,employee:false,approval:true,enabled:true,today:'2027-01-16',
    operations:{run:fn().mockResolvedValue(true),check:fn(),disabled:false,busy:false,unknown:false,results:[],error:null},
    reviews:[],returnHref:'/app/attendance-v2/work',onSource:fn()},
  render:args=><div data-testid="day-panel" style={{width:358,maxWidth:'100%'}}><DayDetails {...args}/></div>,
} satisfies Meta<typeof DayDetails>;
export default meta;
type Story=StoryObj<typeof meta>;

export const ReadyDay:Story={
  play:async({args,canvasElement})=>{
    const canvas=within(canvasElement);
    await expect(canvas.getByText(/この日の実績は確認済みです/)).toBeVisible();
    const toggle=canvas.getByText('勤務の補完・訂正',{selector:'summary'});
    const form=toggle.closest('details')!;
    await expect(form).not.toHaveAttribute('open');
    await expect(toggle.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await userEvent.click(toggle);
    await expect(form).toHaveAttribute('open');
    await expect(within(form).getByLabelText(/^開始時刻/)).toBeVisible();
    await expect(within(form).getByLabelText(/^補完・訂正の理由/)).toBeVisible();
    await userEvent.click(toggle);
    await expect(form).not.toHaveAttribute('open');
    await expect(args.operations.run).not.toHaveBeenCalled();
  },
};

const leavePending:WorkEvent={id:id(2),previous:null,kind:'leave',state:'pending',actor:'職員',at:'2027-01-15T08:00:00Z',
  reason:'休暇申請',start:32400,end:39600,seconds:0,mine:false,active:true,unit:'day',leaveId:id(3),minutes:240};

export const FutureLeave:Story={
  args:{day:{...ready,workDate:'2027-01-20',status:'held',reason:'pending',workedSeconds:null,
    intervals:[],history:[leavePending],pending:[leavePending.id]}},
  play:async({args,canvasElement})=>{
    const canvas=within(canvasElement);
    await expect(canvas.getByText('承認待ちの申請を確認してください。')).toBeVisible();
    const request=canvas.getByRole('group',{name:'休暇 承認待ち'});
    await expect(request).toBeVisible();
    await expect(canvas.queryByText('勤務がなかった日を確定')).not.toBeInTheDocument();
    await userEvent.click(within(request).getByRole('button',{name:'申請を承認'}));
    await expect(args.operations.run).toHaveBeenCalledTimes(1);
    await expect(args.operations.run).toHaveBeenCalledWith([expect.objectContaining({mutation:expect.objectContaining({
      operation:'event',staff:staff.id,date:'2027-01-20',pin,command:{verb:'approve',eventId:leavePending.id},
    })})]);
  },
};
