import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import sharp from 'sharp';
import { clickMenu, generateUser, registerClient, registerStaff, setupNewOrg } from './helpers';

test.skip(process.env.CARE_REPORT_IMAGE_LOCAL_E2E !== 'true', '専用アカウントを準備した隔離DBだけで実行');

test('認証済み記録の添付ボタンで専用保存し、再表示と成功監査を1件ずつ確認する', async ({ page }) => {
  test.slow();
  const direct = new URL(process.env.E2E_SUPABASE_TARGET_URL!);
  if (process.env.APP_ENV !== 'test' || direct.hostname !== '127.0.0.1') throw new Error('Local test only');
  const user = generateUser();
  await setupNewOrg(page,user);
  await registerStaff(page,user.name,user.email);
  await registerClient(page,'画像添付E2E 利用者');
  // Create the synthetic draft using the app's own record form and existing Action.
  await clickMenu(page,'記録を作成');
  await page.getByText('画像添付E2E 利用者 様',{exact:true}).click();
  const today = new Date().toISOString().slice(0,10);
  await page.getByLabel('開始日時',{exact:true}).fill(today+'T09:00');
  await page.getByLabel('終了日時',{exact:true}).fill(today+'T10:00');
  await page.getByLabel('サービス提供').fill('1');
  await page.getByLabel('移動',{exact:true}).fill('0.5');
  await page.getByLabel('精算額').fill('0');
  const draftButton=page.getByRole('button',{name:'下書き',exact:true});
  await draftButton.click();
  const admin=createClient(direct.origin,process.env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false,autoRefreshToken:false}});
  const { data: org,error: orgError }=await admin.from('organizations').select('id').eq('name',user.orgName).single();
  expect(orgError).toBeNull();
  const {data: client,error: clientError}=await admin.from('clients').select('id').eq('organization_id',org!.id).eq('name','画像添付E2E 利用者').single();
  expect(clientError).toBeNull();
  await expect.poll(async()=>{
    const result=await admin.from('reports').select('id',{count:'exact',head:true}).eq('client_id',client!.id).eq('status','draft');
    return result.count;
  }).toBe(1);
  const { data: report,error: reportError }=await admin.from('reports').select('id,client_id').eq('client_id',client!.id).eq('status','draft').single();
  expect(reportError).toBeNull();
  expect(report!.id).toMatch(/^[a-f0-9-]{36}$/);
  await page.goto('/app/record/'+report!.client_id+'?reportId='+report!.id);
  await expect(page.getByRole('heading',{name:'画像添付',exact:true})).toBeVisible();
  const attachment=page.locator('input[type=file][accept="image/*"]');
  await expect(attachment).toBeEnabled();
  const png=await sharp({create:{width:116,height:52,channels:3,background:'#26a868'}}).png().toBuffer();
  await attachment.setInputFiles({name:'SYNTHETIC.png',mimeType:'image/png',buffer:png});
  await expect(page.getByText('画像をアップロードしました',{exact:true})).toBeVisible({timeout:30_000});
  const displayed=page.locator('h6').filter({hasText:'画像添付'}).locator('..').locator('img');
  await expect.poll(()=>displayed.first().evaluate((i: HTMLImageElement)=>[i.naturalWidth,i.naturalHeight])).toEqual([116,52]);
  await page.reload();
  await expect.poll(()=>displayed.first().evaluate((i: HTMLImageElement)=>[i.naturalWidth,i.naturalHeight])).toEqual([116,52]);
  const db=process.env.CARE_REPORT_IMAGE_TEST_DB_CONTAINER!;
  if (!/^supabase_db_care-image-full-e2e-local$/.test(db)) throw new Error('Unexpected local database name');
  const sql=`SELECT (SELECT count(*) FROM public.report_images WHERE report_id='${report!.id}'),(SELECT count(*) FROM public.report_image_upload_events WHERE report_id='${report!.id}' AND completed_at IS NOT NULL),(SELECT count(*) FROM public.audit_events WHERE resource_id='${report!.id}' AND action_type='report_image.upload' AND outcome='success'),(SELECT count(*) FROM storage.objects WHERE bucket_id='report-images' AND name LIKE '%/${report!.id}/%.webp');`;
  const rows=execFileSync('docker',['exec',db,'psql','-XAt','-v','ON_ERROR_STOP=1','-U','postgres','-c',sql],{encoding:'utf8'}).trim();
  expect(rows).toBe('1|1|1|1');
});
