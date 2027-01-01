import { useState } from 'react';
import { AppButton, DateTimeField, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { savePayrollFormerWindow } from '@/app/actions/normalPayroll';
import type { Former } from '@/features/attendance/payroll/schema';
import { resultNotice, shiftDay, unknownNotice, type Notice } from '@/features/attendance/payroll/presentation';
import { readActionResult } from '@/utils/actionResult';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';

type Props = {
  org: string; staffId: string; former: Former; firstDay: string; disabled: boolean;
  refresh: () => Promise<void>; saving: (pending: boolean) => void;
};
const purposeLabel = { disclosure: '開示依頼', inquiry: '訂正方法の案内依頼', correction: '訂正申請' };

export function FormerWindow({ org, staffId, former, firstDay, disabled, refresh, saving }: Props) {
  const [notice, setNotice] = useState<Notice>();
  async function submit(form: FormData | null) {
    if (disabled) return;
    const from = form && String(form.get('from') ?? '');
    const last = form && String(form.get('last') ?? '');
    if (form && (!from || !last || last < from)) {
      setNotice({ severity: 'warning', text: '受付期間を確認してください。' });
      return;
    }
    const lifetime = captureWorkspaceSession();
    saving(true);
    try {
      const result = await readActionResult(savePayrollFormerWindow(org, {
        staffId, employment: former.employment, previous: former.previous, from,
        until: last ? shiftDay(last, 1) : null, request: crypto.randomUUID(),
      }));
      if (!lifetime.aborted) setNotice(resultNotice(result, form ? '訂正の受付期間を保存しました。' : '訂正の受付を終了しました。'));
    } catch {
      if (!lifetime.aborted) setNotice(unknownNotice);
    } finally {
      if (!lifetime.aborted) {
        await refresh();
        saving(false);
      }
    }
  }
  return <SectionCard><Stack spacing={1.5} sx={{ overflowWrap: 'anywhere' }}>
    <Typography variant="h6" component="h2">退職後の本人窓口</Typography>
    <Typography variant="body2">開示と案内の依頼は、明細の閲覧期間が終了した後も受け付けます。
      日付を指定した訂正申請は受付期間内に限ります。申請で給与が自動的に変わることはありません。</Typography>
    {former.receipts.map(contact => <Stack key={contact.receipt}>
      <Typography>{contact.filed}　{purposeLabel[contact.purpose]}{contact.day && '　対象日 ' + contact.day}</Typography>
      <Typography variant="body2" color="text.secondary">受付番号　{contact.receipt}</Typography>
    </Stack>)}
    {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}
    <form key={former.previous ?? 'initial'} onSubmit={event => {
      event.preventDefault();
      void submit(new FormData(event.currentTarget));
    }}>
      <Stack spacing={1.5}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <DateTimeField kind="date" label="訂正の受付開始日" name="from" required disabled={disabled}
            defaultValue={former.from ?? ''} slotProps={{ htmlInput: { min: firstDay } }} />
          <DateTimeField kind="date" label="受付最終日" name="last" required disabled={disabled}
            defaultValue={former.until ? shiftDay(former.until, -1) : ''} slotProps={{ htmlInput: { min: firstDay } }} />
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <AppButton type="submit" variant="outlined" disabled={disabled}>受付期間を保存</AppButton>
          {former.from && <AppButton type="button" variant="text" disabled={disabled} onClick={() => submit(null)}>受付を終了</AppButton>}
        </Stack>
      </Stack>
    </form>
  </Stack></SectionCard>;
}
