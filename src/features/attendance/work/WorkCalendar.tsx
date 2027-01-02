'use client';

import { useId, useState, type KeyboardEvent } from 'react';
import { AppButton, DataTable, type DataTableColumn } from '@/components/ui';
import { Box, Stack, Typography } from '@/components/ui/mui';
import { designTokens } from '@/theme';
import type { DayPickerProps } from '@/app/app/attendance-v2/work/WorkExplorer';
import type { WorkDay } from './contract';
import { clock, dateShift, dayLabel, duration, workDayPresentation, monthOf, monthRange, shortDate, weekLabels } from './format';

const compact = '@container (max-width: 38rem)';
const labels = {
  予: '予定', 実: '実働', 休: '休日', 暇: '休暇', 待: '承認待ち', 非: '非勤務',
  要: '要確認', 外: '対象外', 欠: '未取得', 未: '未確認', 進: '進行中',
};
type Mark = keyof typeof labels;
type Cell = { date: string; day?: WorkDay };

function plan(day: WorkDay) {
  if (day.plans.length === 1) return clock(day.plans[0][0]) + '〜' + clock(day.plans[0][1]);
  if (day.plans.length > 1) return day.plans.length + '件';
  return day.plannedSeconds ? duration(day.plannedSeconds) : 'なし';
}

function actual(day: WorkDay, today: string) {
  if (workDayPresentation(day,today).routine) return '—';
  return duration(day.workedSeconds) + (day.status === 'held' && day.workedSeconds !== null ? '（反映済み）' : '');
}

function hasLeave(day: WorkDay) {
  return day.fullLeave || Boolean(day.paidLeaveSeconds)
    || day.history.some(e => e.active && e.kind === 'leave' && e.state === 'confirmed');
}

// A confirmed full day already has 休暇 as its primary status.
function dayNotes(day: WorkDay) {
  const notes: string[] = [];
  if (day.status === 'excluded') return notes;
  if (day.holiday) notes.push('休日');
  if (hasLeave(day) && dayLabel(day) !== '休暇') notes.push('休暇');
  return notes;
}

function describe(day: WorkDay | undefined, today: string) {
  if (!day || day.status === 'excluded') return undefined;
  return ['予定 ' + plan(day), '実働 ' + actual(day,today), ...dayNotes(day)].join('、');
}

function marks(day: WorkDay | undefined, today: string): [Mark, string][] {
  if (!day) return [['欠', '未取得']];
  if (day.status === 'excluded') return [['外', '対象外']];
  const result: [Mark, string][] = [];
  const label = dayLabel(day,today);
  const presentation = workDayPresentation(day,today);
  if (day.plans.length || day.plannedSeconds) result.push(['予', '予定 ' + plan(day)]);
  if (day.holiday) result.push(['休', '休日']);
  if (day.workedSeconds !== null && (!day.nonwork && !day.fullLeave || day.workedSeconds > 0)) {
    result.push(['実', '実働 ' + actual(day,today)]);
  }
  if (hasLeave(day)) result.push(['暇', '休暇']);
  if (day.nonwork) result.push(['非', '非勤務']);
  if (presentation.pending) {
    result.push(['待', '承認待ち']);
  }
  if (label === '要確認') result.push(['要', '要確認']);
  if (label === '未確認' || label === '予定のみ') result.push(['未', label]);
  if (presentation.routine === 'today') result.push(['進', '進行中']);
  if (presentation.routine === 'future' && !day.plans.length && !day.plannedSeconds) result.push(['予', '予定なし']);
  return result;
}

function Summary({ cells, today }: { cells: Cell[]; today: string }) {
  const active = cells.flatMap(({ day }) => day && day.status !== 'excluded' ? [day] : []);
  const missing = cells.some(cell => !cell.day);
  if (!active.length) return <Typography>{missing ? '勤務は未取得です。' : 'この期間は全日が対象外です。'}</Typography>;
  // A held day can have actual work from approved sources. It counts as a
  // calendar day with work, but is outside the confirmed-hours subtotal.
  const confirmed = active.flatMap(d => d.status === 'ready' && d.workedSeconds !== null ? [d.workedSeconds] : []);
  const seconds = confirmed.reduce((total, n) => total + n, 0);
  const measured = active.flatMap(d => d.workedSeconds === null ? [] : [d.workedSeconds]);
  const partial = missing || confirmed.length !== active.length;
  const values = [
    ['確認済み実働' + (partial ? '（一部）' : ''), confirmed.length ? duration(seconds) : '確認済みなし'],
    ['実働のある暦日', measured.length
      ? measured.filter(n => n > 0).length + '日' + (missing || measured.length < active.length ? '（一部）' : '')
      : '未確認'],
    ['要対応', active.filter(d => workDayPresentation(d,today).attention).length + '日'],
  ];
  return <Box>
    <Stack component="dl" direction="row" useFlexGap flexWrap="wrap" spacing={1.5}
      sx={{ m: 0, '& > div + div': { pl: 1.5, borderLeft: 1, borderColor: 'divider' } }}>
      {values.map(([label, value]) => <Box key={label}>
        <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
        <Typography component="dd" variant="h6" sx={{ m: 0, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
      </Box>)}
    </Stack>
    {missing && <Typography variant="body2">未取得の日を除いて表示しています。</Typography>}
  </Box>;
}

// Arrows preview dates without changing the current detail or its input.
function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number, date: string) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const weekday = new Date(date).getUTCDay();
  const jumps: Record<string, number> = {
    ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday,
  };
  const offset = jumps[event.key];
  if (offset === undefined) return;
  event.preventDefault();
  const cells = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[data-work-date]');
  if (!cells?.length) return;
  let next = Math.max(0, Math.min(cells.length - 1, index + offset));
  const step = event.key === 'Home' ? 1 : event.key === 'End' ? -1 : Math.sign(offset);
  while (cells[next]?.disabled) next += step;
  cells[next]?.focus();
}

type DaysProps = Pick<DayPickerProps, 'today' | 'focus' | 'onDay'> & { cells: Cell[] };

function CalendarGrid({ cells, today, focus, onDay }: DaysProps) {
  const gridId = useId();
  const [cursor, setCursor] = useState('');
  const current = cursor || focus;
  const first = cells.find(c => c.day && c.day.status !== 'excluded');
  const tabStop = cells.some(c => c.date === current && c.day && c.day.status !== 'excluded') ? current : first?.date;
  const used = new Set<Mark>();
  const dates = cells.map(({ date, day }, index) => {
    const hints = marks(day,today);
    hints.forEach(([key]) => used.add(key));
    const selected = focus === date;
    const disabled = !day || day.status === 'excluded';
    const description = gridId + date;
    return <AppButton key={date} variant="text" disabled={disabled} data-work-date={date}
      aria-label={'勤務日 ' + date + ' ' + (day ? dayLabel(day,today) : '未取得')}
      aria-describedby={description} aria-current={today === date ? 'date' : undefined}
      aria-pressed={selected} tabIndex={date === tabStop ? 0 : -1}
      onFocus={() => setCursor(date)}
      onClick={() => onDay(date)} onKeyDown={event => moveFocus(event, index, date)}
      sx={{
        gridColumnStart: index === 0 ? new Date(date).getUTCDay() + 1 : undefined,
        flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start',
        p: 0.5, minWidth: 44, minHeight: 72, fontWeight: 400, textAlign: 'left',
        whiteSpace: 'normal', overflowWrap: 'anywhere', borderRadius: 0, lineHeight: 1.35, boxShadow: 'none',
        borderRight: 1, borderBottom: 1, borderColor: 'divider',
        color: 'text.primary', bgcolor: 'background.paper',
        '&:hover': { bgcolor: 'action.hover' },
        '&[aria-pressed=true]': {
          bgcolor: 'action.selected', '& time': { fontWeight: 700, textDecoration: 'underline' },
        },
        '&:focus-visible': { outline: '3px solid', outlineOffset: -4, outlineColor: 'primary.dark' },
        '&.Mui-disabled': { color: 'text.secondary', bgcolor: 'background.subtle' },
        [compact]: { minHeight: 48, p: 0.25 },
      }}>
      <Box component="time" dateTime={date} sx={{ fontWeight: 500, fontSize: '0.875rem', alignSelf: 'start',
        ...(today === date && { textDecoration: 'underline', textUnderlineOffset: '0.15em', color: 'primary.dark' }) }}>
        {index > 0 && date.endsWith('-01') ? Number(date.slice(5, 7)) + '/' : ''}{Number(date.slice(-2))}
      </Box>
      <span id={description} hidden>{describe(day,today)}</span>
      <Box component="span" aria-hidden sx={theme => ({
        fontSize: theme.typography.caption.fontSize, display: 'flex', flexWrap: 'wrap', columnGap: 0.5,
        [compact]: { fontSize: '0.75rem' },
      })}>
        {hints.map(([key, text]) => <Box component="span" key={key} sx={{
          width: '100%', color: key === '予' && !selected ? 'text.secondary' : 'inherit',
          [compact]: { width: 'auto', '& > span': { display: 'none' }, '&::before': { content: '"' + key + '"' } },
        }}><span>{text}</span></Box>)}
      </Box>
    </AppButton>;
  });
  return <Box sx={{ containerType: 'inline-size', minWidth: 0 }}>
    <Box sx={{ overflowX: 'auto' }}>
      <Box role="group" aria-label="勤務日の選択"
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setCursor(''); }} sx={{
        display: 'grid', gridTemplateColumns: 'repeat(7,minmax(44px,1fr))', minWidth: 309,
        bgcolor: 'background.subtle', borderTop: 1, borderLeft: 1, borderColor: 'divider',
      }}>
        {weekLabels.map(name => <Typography key={name} aria-hidden variant="body2" align="center"
          sx={{ py: 0.5, borderBottom: 1, borderColor: 'divider', color: 'text.secondary' }}>{name}</Typography>)}
        {dates}
      </Box>
    </Box>
    <Stack direction="row" useFlexGap flexWrap="wrap" columnGap={1.5}
      sx={{ display: 'none', mt: 1, [compact]: { display: 'flex' } }}>
      {Array.from(used, key => <Typography key={key} variant="body2">{key} {labels[key]}</Typography>)}
    </Stack>
  </Box>;
}

function DayList({ cells, focus, today, onDay }: DaysProps) {
  const listId = useId();
  const choose = ({ date, day }: Cell) => <AppButton variant="text" onClick={() => onDay(date)}
    disabled={!day || day.status === 'excluded'} data-work-date={date} aria-pressed={focus === date}
    aria-current={date === today ? 'date' : undefined} aria-label={'勤務日 ' + date + ' ' + (day ? dayLabel(day,today) : '未取得')}
    aria-describedby={listId + date}
    sx={{ minHeight: designTokens.touch.button, color: 'primary.dark',
      bgcolor: date === focus ? 'action.selected' : undefined,
      fontWeight: date === focus ? 600 : undefined }}>
    {shortDate(date)}<span id={listId + date} hidden>{describe(day,today)}</span>
  </AppButton>;
  const columns: DataTableColumn<Cell>[] = [
    { key: 'date', header: '日付', render: choose },
    { key: 'plan', header: '予定', render: ({ day }) => day && day.status !== 'excluded' ? plan(day) : '—' },
    { key: 'actual', header: '実働', render: ({ day }) => day && day.status !== 'excluded' ? actual(day,today) : '—' },
    { key: 'state', header: '勤務の状態', render: ({ day }) => day ? [...dayNotes(day), dayLabel(day,today)].join('　') : '未取得' },
  ];
  return <DataTable rows={cells} columns={columns} getRowKey={c => c.date} minWidth={420}
    getRowSx={cell => ({ bgcolor: cell.date === focus ? 'action.selected' : undefined })}
    mobileCardRender={cell => <Box>
      {choose(cell)}
      <Typography variant="body2">{columns.slice(1).map(col =>
        <Box component="span" key={col.key} sx={{ mr: 1 }}>{col.header} {col.render(cell)}</Box>)}</Typography>
    </Box>} />;
}

/** Presentation only. Dates are the office's JST labels from the existing single period read. */
export function WorkCalendar({ days, start, end, focus, today, view, onDay, onView }: DayPickerProps) {
  const month = monthOf(start);
  const range = monthRange(month);
  const byDate = new Map(days.map(day => [day.workDate, day]));
  const cells = Array.from({ length: (Date.parse(end) - Date.parse(start)) / 86400000 }, (_, i) => {
    const date = dateShift(start, i);
    return { date, day: byDate.get(date) };
  });
  const title = range.start === start && range.end === end
    ? month.slice(0, 4) + '年' + Number(month.slice(5)) + '月の勤務'
    : start + '〜' + dateShift(end, -1) + 'の勤務';
  const Display = view === 'list' ? DayList : CalendarGrid;
  return <Stack spacing={1.5} sx={{ minWidth: 0 }}>
    <Summary cells={cells} today={today} />
    <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1}
      sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
      <Typography component="h2" variant="h6">{title}</Typography>
      <Stack direction="row" role="group" aria-label="勤務の表示方法" useFlexGap flexWrap="wrap">
        {(['calendar', 'list'] as const).map(choice => <AppButton key={choice} variant="outlined"
          intent="secondary" aria-pressed={choice === view} onClick={() => { if (choice !== view) onView(choice); }}
          sx={{ '&[aria-pressed=true]': { bgcolor: 'action.selected', color: 'primary.dark' } }}>
          {choice === 'calendar' ? 'カレンダー' : '一覧'}
        </AppButton>)}
      </Stack>
    </Stack>
    <Display cells={cells} focus={focus} today={today} onDay={onDay} />
  </Stack>;
}
