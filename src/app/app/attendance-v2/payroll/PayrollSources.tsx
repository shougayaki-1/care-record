import { useCallback, useEffect, useRef } from 'react';
import { readWork } from '@/app/actions/attendanceWork';
import { AppButton } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { payrollHref, type PayrollLocation } from '@/features/attendance/payroll/location';
import { LoadState, renderQueryError } from '@/features/attendance/payroll/workspace';
import { clock, duration } from '@/features/attendance/work/format';
import { workSourceHref } from '@/features/attendance/work/sourceLocation';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { readActionResult } from '@/utils/actionResult';

type Props = {
  org: string; staffId: string; start: string; end: string; scope: PayrollLocation; disabled: boolean;
};

const states = { pending: '承認待ち', approved: '承認済み', remanded: '差戻し', conflict: '要訂正' };

export function PayrollSources({ org, staffId, start, end, scope, disabled, expanded, setExpanded }: Props & {
  expanded: boolean; setExpanded: (expanded: boolean) => void;
}) {
  return <Stack spacing={1}>
    <AppButton intent="secondary" variant="text" sx={{ alignSelf: 'flex-start' }} disabled={disabled} aria-expanded={expanded}
      onClick={() => {
        if (expanded && scope.day) window.history.replaceState(null, '', payrollHref({ ...scope, day: undefined }));
        setExpanded(!expanded);
      }}>{expanded ? '勤務原本を閉じる' : '勤務原本を確認'}</AppButton>
    {expanded && <SourceList org={org} staffId={staffId} start={start} end={end} scope={scope} disabled={disabled} />}
  </Stack>;
}

function SourceList({ org, staffId, start, end, scope, disabled }: Props) {
  const day = scope.day;
  const restored = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    const page = await readActionResult(readWork(org, {
      selected: staffId, employee: false, start, end, filter: '', group: '', page: 0,
    }));
    const member = page.staff.find(person => person.id === staffId);
    return member?.days.filter(d => start <= d.workDate && d.workDate < end && d.sources.length > 0) ?? [];
  }, [org, staffId, start, end]);
  const query = useRecordQuery({
    organizationId: org, queryKey: 'salary-sources/' + [staffId, start, end].join('/'),
    empty: null, load, onError: renderQueryError,
  });
  const ready = Boolean(query.data);
  useEffect(() => {
    if (ready && day && document.activeElement?.matches('body, #payroll-detail h2')) {
      restored.current?.focus({ preventScroll: true });
      restored.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [ready, day]);

  return <>
      <Typography variant="body2" color="text.secondary">現在の原本です。給与の確定時点から訂正されている場合があります。</Typography>
      {!query.data ? <LoadState error={query.error} retry={query.refresh} />
        : !query.data.length ? <Alert severity="info">この期間に確認できる原本はありません。</Alert>
        : query.data.map(d => <Stack key={d.workDate} role="group" aria-label={d.workDate + 'の原本'}
          tabIndex={-1} ref={d.workDate === day ? restored : undefined} sx={{ pt: 1, borderTop: 1, borderColor: 'divider' }}>
          <Typography>{d.workDate}　実働 {duration(d.workedSeconds)}</Typography>
          {d.sources.map((source, index) => {
            const href = workSourceHref(source, d.workDate, payrollHref(scope));
            const label = (source.kind === 'visit' ? '提供記録' : '内勤') + '　' + clock(source.start) + '〜' + clock(source.end);
            return <Stack key={index} direction="row" gap={1} alignItems="center" justifyContent="space-between" flexWrap="wrap">
              <Typography variant="body2">{label}　{states[source.state]}　記録の版 {source.revision}
                {source.continued && source.origin && '　' + source.origin + 'から継続'}</Typography>
              {href ? <AppButton variant="text" disabled={disabled || query.loading} href={href}
                aria-label={d.workDate + ' ' + label + 'の原本を開く' + (d.sources.length > 1 ? '（' + (index + 1) + '件目）' : '')}
                onClick={() => window.history.replaceState(null, '', payrollHref({ ...scope, day: d.workDate }))}>原本を開く</AppButton>
                : <Typography variant="body2" color="text.secondary">原本を開けません</Typography>}
            </Stack>;
          })}
        </Stack>)}
  </>;
}
