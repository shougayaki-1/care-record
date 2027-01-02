'use client';
import {useState,type ReactNode} from 'react';
import {Alert,Box,Collapse,Stack,Typography} from '@/components/ui/mui';
import {AppButton,AppTextField} from '@/components/ui';

/** Local clipboard only. Never reads from the clipboard, persists, or sends. */
export function McpComparisonSource({source,disabled,children}:{source:unknown|null;disabled:boolean;children?:ReactNode}){
  const [open,setOpen]=useState(false);
  const [notice,setNotice]=useState<{kind:'copied'|'failed';text:string}|null>(null);
  const text=source===null||disabled?'':JSON.stringify(source,null,2);
  async function copy(){
    if(!text||disabled)return;
    setNotice(null);
    try{await navigator.clipboard.writeText(text);setNotice({kind:'copied',text});}
    catch{setNotice({kind:'failed',text});}
  }
  return <Box>
    <AppButton variant="text" intent="secondary" disabled={disabled} aria-expanded={open}
      onClick={()=>{setOpen(!open);setNotice(null);}}>比較用の現在値を確認</AppButton>
    <Collapse in={open} mountOnEnter unmountOnExit>
      <Stack spacing={1.5} sx={{pt:1}}>
        <Typography variant="body2">外部AIに提供できる情報だけを本人が確認してコピーしてください。自動送信は行いません。</Typography>
        {children}
        {text?<AppTextField label="比較用JSON（現在値・選択対象）" value={text} multiline minRows={3} maxRows={8} fullWidth slotProps={{input:{readOnly:true}}}/>:<Alert severity="warning">現在値・対象を確認できません。変更中の設定を保存または再取得してください。</Alert>}
        <AppButton variant="outlined" disabled={!text} onClick={()=>void copy()}>比較用JSONをコピー</AppButton>
        <Typography variant="body2" role="status">{notice?.text===text&&notice.kind==='copied'?'端末にコピーしました。外部へ送信していません。':notice?.text===text&&notice.kind==='failed'?'コピーできませんでした。表示されたJSONを選択してコピーしてください。':null}</Typography>
      </Stack>
    </Collapse>
  </Box>;
}
