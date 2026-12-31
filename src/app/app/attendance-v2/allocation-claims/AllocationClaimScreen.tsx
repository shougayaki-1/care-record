'use client';
import { useActionState,useId,useState,useSyncExternalStore } from 'react';
import { AppButton,AppTextField,PageBody,PageHeader,PageLayout,PageSection } from '@/components/ui';
import { Alert,Box,Stack,Typography } from '@/components/ui/mui';
import { exactAllocationOperand } from './exactAllocationOperand';
import type { AllocationClaimCard,AllocationClaimReply,AllocationClaimView } from './allocationClaimWeb';

// Keep the client module free of server-only imports.
const path='/app/attendance-v2/allocation-claims';
const kinds={allowance:'手当',expense:'経費（賃金とは別）'};
const phases={submit:'本人提出待ち',pending:'別担当者の独立確認待ち',confirm:'独立確認の対象',confirmed:'根拠確認済み',returned:'返戻済み'};
const units={visit:'訪問の対象件数',distance:'確認する距離（km）','actual-cost':'申告した実費（円）'};
const suffix={visit:' 件',distance:' km','actual-cost':' 円'};
const warning='対象の確認済み原本と支給項目に基づいて数量・実費を提出し、別の担当者が確認します。単価による金額計算、給与確定、経費の支払ではありません。';

// Only fixed phase names can be carried between screens. The fragment never
// becomes a cursor, a claim input, or a condition on the authorized reader.
type Phase=AllocationClaimCard['stage'];
const phaseKeys=Object.keys(phases) as Phase[];
const phaseEvent='allocation-claim-filter';
function subscribePhase(listener:()=>void){
 window.addEventListener('hashchange',listener);
 window.addEventListener(phaseEvent,listener);
 return ()=>{
  window.removeEventListener('hashchange',listener);
  window.removeEventListener(phaseEvent,listener);
 };
}
function phaseHash(phase:Phase|null){return phase?'#claims-'+phase:'';}
function usePhase(){
 return useSyncExternalStore(subscribePhase,
  ()=>phaseKeys.find(key=>phaseHash(key)===window.location.hash)??null,()=>null);
}
function choosePhase(phase:Phase|null){
 window.history.replaceState(window.history.state,'',window.location.pathname+window.location.search+phaseHash(phase));
 window.dispatchEvent(new Event(phaseEvent));
}

function Summary({task}:Readonly<{task:AllocationClaimCard}>){
 return <Stack spacing={0.5}>
  <Typography component="h2" variant="subtitle1">{task.workerLabel}：{phases[task.stage]}</Typography>
  <Typography>{task.itemLabel}（{kinds[task.kind]}）</Typography>
  <Typography variant="body2">受付照合番号：<Box component="code" sx={{overflowWrap:'anywhere',userSelect:'all'}}>{task.caseId}</Box></Typography>
  <Typography color="text.secondary" variant="body2">対象日：{task.workDate}（日本時間）／対象月：{task.periodFrom} から {task.periodUntil} の前日まで</Typography>
  {task.replacesPrior&&<Typography color="text.secondary" variant="body2">訂正の受付です。以前の確認記録は変更しません。</Typography>}
 </Stack>;
}
type InboxProps=Readonly<{after?:string;tasks:readonly AllocationClaimCard[];nextCursor:string|null}>;
export function AllocationClaimList(props:InboxProps){
 return <ClaimInbox key={props.after??'first'} {...props}/>;
}
function ClaimInbox({tasks,nextCursor,after}:InboxProps){
 const fieldId=useId();
 const [receipt,setReceipt]=useState('');
 const phase=usePhase();
 const hash=phaseHash(phase);
 // Only server-admitted cards supply destinations. Never carry the typed receipt to another page.
 const scoped=phase?tasks.filter(task=>task.stage===phase):tasks;
 const visible=receipt?scoped.filter(task=>task.caseId===receipt):scoped;
 return <PageLayout><PageBody maxWidth={820}>
  <PageHeader title="訪問・距離・実費の根拠" description="現在の専用権限で開ける担当案件だけを表示します。"/>
  <Stack spacing={2}><Alert severity="info">{warning}</Alert>
   <Stack spacing={1}>
    <Typography component="h2" variant="subtitle1">このページの担当案件</Typography>
    <Stack role="group" aria-label="このページの状態で絞り込む" direction="row" useFlexGap spacing={1} sx={{flexWrap:'wrap'}}>
     {([null,...phaseKeys]).map(key=>{
      const count=key?tasks.filter(task=>task.stage===key).length:tasks.length;
      if(!count&&phase!==key)return null;
      return <AppButton key={key??'all'} type="button" intent="secondary" variant={phase===key?'outlined':'text'}
       aria-pressed={phase===key} onClick={()=>choosePhase(key)} sx={{minHeight:44,whiteSpace:'normal'}}>
       {key?phases[key]:'すべて'} {count}件
      </AppButton>;
     })}
    </Stack>
    <AppTextField id={fieldId} label="受付照合番号で絞り込む（任意）" value={receipt} autoComplete="off"
     onChange={event=>setReceipt(event.target.value)}
     slotProps={{htmlInput:{spellCheck:false,autoCapitalize:'none'}}}
     helperText="このページで選択した状態の案件を完全一致で探します。原本との照合は案件を開いて行ってください。"/>
    {receipt&&<AppButton type="button" variant="text" sx={{minHeight:44,alignSelf:'flex-start'}}
     onClick={()=>{setReceipt('');document.getElementById(fieldId)?.focus();}}>番号の絞り込みを解除</AppButton>}
    <Typography role="status" variant="body2">{receipt&&!visible.length
     ? 'このページの選択した状態に一致する案件はありません。番号・状態・ページを確認してください。'
     : visible.length
     ? 'このページの'+tasks.length+'件中'+visible.length+'件を表示しています。'
     : 'このページに該当する案件はありません。「すべて」でほかの状態を確認できます。'}</Typography>
   </Stack>
   {visible.map(task=><PageSection component="section" key={task.caseId}><Stack spacing={1}>
     <Summary task={task}/><AppButton href={path+'/'+task.caseId+(after?'?after='+encodeURIComponent(after):'')+hash}>担当案件を確認</AppButton>
   </Stack></PageSection>)}
   {nextCursor&&<AppButton href={path+'?after='+nextCursor+hash} variant="outlined">次の担当案件</AppButton>}
   <AppButton href={path+hash} variant="text">担当一覧の最初に戻る</AppButton>
   <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
  </Stack>
 </PageBody></PageLayout>;
}
type ActionReply=AllocationClaimReply & {inboxAvailable?:boolean};
type Action=(form:FormData)=>Promise<ActionReply>;
export function AllocationClaimScreen({view,action,returnAfter}:Readonly<{returnAfter?:string;view:AllocationClaimView;action?:Action}>){
 const hash=phaseHash(usePhase());
 const query=(returnAfter?'?after='+encodeURIComponent(returnAfter):'')+hash;
 const [operand,setOperand]=useState('');
 const [receipt,setReceipt]=useState('');
 const validOperand=exactAllocationOperand(view.unit,operand);
 const mismatch=receipt!==view.caseId;
 const invalidOperand=view.stage==='submit'&&!validOperand;
 const [response,submit,pending]=useActionState<ActionReply|null,FormData>(async(previous,form)=>{
  if(previous)return previous;
  if(!action)return {status:'held'};
  try{return await action(form);}catch{return {status:'unknown'};}
 },null);
 const decided=response?.status==='confirmed'||response?.status==='returned';
 return <PageLayout><PageBody maxWidth={820}>
   <PageHeader title="訪問・距離・実費の根拠の確認" description="特定の確認済み訪問原本と支給項目に対応する一件の根拠です。"/>
   <Stack spacing={2}><Alert severity="info">{warning}</Alert>
    <PageSection component="section"><Stack spacing={1.5}>
     {!response&&<>
      <Summary task={view}/>
      <Typography color="text.secondary">保護された経路で受け取った原本の受付照合番号と、上の番号が完全に一致することを確認してください。原本が特定できない場合は提出・確定しないでください。既存提供記録の件数や交通費既定値はそのまま根拠とは扱いません。</Typography>
      {view.operand!==null?<Typography>提出した{units[view.unit]}：{view.operand}{suffix[view.unit]}（原精度）</Typography>:
       <Typography color="text.secondary">未提出の数量をゼロとはみなしません。</Typography>}
     </>}
     {response?.status==='submitted'?<Alert severity="success" role="status">本人提出を記録しました。別担当者の独立確認待ちです。</Alert>:
      response?.status==='confirmed'?<Alert severity="success" role="status">独立確認を記録しました。給与・経費の支払は未確定です。</Alert>:
      response?.status==='returned'?<Alert severity="info" role="status">返戻を記録しました。訂正は別の受付から行います。</Alert>:
      response?.status==='held'?<Alert severity="warning">処理しませんでした。担当一覧から原本、版、権限を確認してください。</Alert>:
      response?.status==='unknown'?<Alert severity="warning">結果を確認できません。同じ操作を再送せず、担当一覧から状態を確認してください。</Alert>:
      action&&view.canAct?<Box component="form" action={submit} aria-busy={pending} onSubmit={event=>{
         const button=(event.nativeEvent as SubmitEvent).submitter;
         if(view.stage==='confirm'&&button?.getAttribute('value')==='returned')return;
         const fields=new FormData(event.currentTarget);
         if(fields.get('sourceReceipt')!==view.caseId||
           (view.stage==='submit'&&(!exactAllocationOperand(view.unit,fields.get('operand'))||fields.get('operand')!==operand))){
           event.preventDefault();
         }
        }}><Stack spacing={1.5}>
        {view.stage==='submit'&&<AppTextField name="operand" label={units[view.unit]} type="text" required disabled={pending}
         value={operand} onChange={event=>setOperand(event.target.value)} error={operand!==''&&!validOperand}
         helperText={view.unit==='visit'?'この原本について 0 または 1 を明示してください。':view.unit==='distance'?'半角数字で整数部6桁以内、小数部6桁以内の距離を丸めず入力してください。':'半角数字で1億円以下、小数部6桁以内の実費を丸めず入力してください。'}
         slotProps={{htmlInput:{inputMode:view.unit==='visit'?'numeric':'decimal',autoComplete:'off',maxLength:17}}}/>}
        {view.stage==='submit'&&operand!==''&&(validOperand
          ?<Typography role="status">提出前の確認：{view.workDate}（日本時間）／{operand}{suffix[view.unit]}（原精度）</Typography>
          :<Alert severity="warning">入力値を確認してください。符号、空白、桁区切り、余分な先頭のゼロは使えません。</Alert>)}
        {view.stage==='confirm'&&<Alert severity="warning">提出された値と保護原本・対象条件を独立して確認します。確認できない場合は返戻してください。</Alert>}
        <AppTextField value={receipt} onChange={event=>setReceipt(event.target.value)} error={receipt!==''&&mismatch}
          name="sourceReceipt" label="保護原本に付された受付照合番号" type="text" required={view.stage==='submit'} disabled={pending}
          helperText={view.stage==='submit'?'保護原本の番号をそのまま入力してください。一致しない時は提出できません。':'独立確認には番号の完全一致が必要です。原本を確認できなければ入力せず返戻できます。'}
          slotProps={{htmlInput:{autoComplete:'off',maxLength:37}}}/>
        {receipt!==''&&mismatch&&<Alert severity="warning">受付照合番号が一致しません。保護原本と照合してください。</Alert>}
        <AppTextField type="password" name="password" label="現在のパスワード" autoComplete="current-password" required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}}/>
        {view.stage==='submit'?<AppButton type="submit" disabled={pending||invalidOperand||mismatch} loading={pending}>本人確認して提出</AppButton>:<Stack direction={{xs:'column',sm:'row'}} spacing={1}>
         <AppButton type="submit" name="decision" value="confirmed" disabled={pending||mismatch} loading={pending}>本人確認して独立確認</AppButton>
         <AppButton type="submit" name="decision" value="returned" variant="outlined" disabled={pending}>確認できないため返戻</AppButton>
        </Stack>}
      </Stack></Box>:<Typography variant="body2" color="text.secondary">{view.stage==='pending'?'独立確認前の値です。':view.stage==='confirmed'?'確認済み原本ですが、給与額や支払の確定ではありません。月締め後、別の専用権限と変動項目の確認済み単価・規程が揃う場合に給与候補画面から個別候補を確認できます。':view.stage==='returned'?'返戻された値は確認済み根拠ではありません。':'現在の権限では操作できません。'}</Typography>}
      {response&&!decided&&<>
       <Typography color="text.secondary" variant="body2">操作前に表示していた状態は現在の状態とは限りません。現在の専用読取権限で読み直してください。確認者の権限で読めなくなった場合は担当一覧を確認してください。</Typography>
       <AppButton href={path+'/'+view.caseId+query} variant="outlined">同じ受付の最新状態を読み戻す</AppButton>
      </>}
    </Stack></PageSection>
    {decided?<Stack spacing={1}>
      <Typography variant="body2">処理した案件は確認担当の一覧から外れることがあります。</Typography>
      {response.inboxAvailable
        ?<AppButton href={path} variant="outlined">担当一覧の最初に戻る</AppButton>
        :<AppButton href="/app" variant="outlined">ホームへ戻る</AppButton>}
    </Stack>:<>
      <AppButton href={path+query} variant="outlined">担当一覧へ戻る</AppButton>
      {returnAfter&&<AppButton href={path+hash} variant="text">担当一覧の最初に戻る</AppButton>}
    </>}
   </Stack>
 </PageBody></PageLayout>;
}
