import { useRef, useState } from 'react';
import { Box, Typography, Stack, FormControlLabel, RadioGroup, Radio, Checkbox, Alert } from '@/components/ui/mui';
import { AppDialog, AppButton } from '@/components/ui';
import { ShiftCalendarViewer } from '../ShiftCalendarViewer';
import type { ShiftMonthPreview, ShiftClearMode } from '@/hooks/shifts/useShiftMonthOperations';

type DialogProps = { open: boolean; targetMonth: string; onClose: () => void; onConfirm: () => void };
export function ShiftMonthClearDialog({ open, targetMonth, onClose, onConfirm, clearMode, onModeChange }: DialogProps & {
    clearMode: ShiftClearMode; onModeChange: (mode: ShiftClearMode) => void;
}) {
    return (
        <AppDialog open={open} onClose={onClose} maxWidth="xs" title={`${targetMonth.slice(0, 4)}年${Number(targetMonth.slice(5))}月の展開シフトを消去`} dividers={false} actions={<><AppButton variant="text" intent="secondary" onClick={onClose}>キャンセル</AppButton><AppButton onClick={onConfirm} intent="danger">消去を実行</AppButton></>}>
            <Typography sx={{ mb: 2 }}>消去方法を選択してください。</Typography>
            <RadioGroup value={clearMode} onChange={(e) => onModeChange(e.target.value as ShiftClearMode)}>
                <FormControlLabel
                    value="unmodified"
                    control={<Radio />}
                    label={
                        <Box sx={{ py: 1 }}>
                            <Typography variant="body2" fontWeight="bold">未変更のシフトだけ消す（推奨）</Typography>
                            <Typography variant="caption" color="text.secondary" display="block">
                                手動で時間調整や担当ヘルパーを変更した箇所のシフトは安全に残し、自動展開したまま手を付けていない予定だけを消去します。
                            </Typography>
                        </Box>
                    }
                />
                <FormControlLabel
                    value="all"
                    control={<Radio />}
                    label={
                        <Box sx={{ py: 1 }}>
                            <Typography variant="body2" fontWeight="bold" color="error">全部一括消去する</Typography>
                            <Typography variant="caption" color="text.secondary" display="block">
                                個別調整・メモ・キャンセル済みの予定も含めて、ひな形から展開された予定をすべてクリアします。
                            </Typography>
                        </Box>
                    }
                />
            </RadioGroup>
        </AppDialog>
    );
}
const jstTime = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function ShiftMonthPreviewContent({ targetMonth, preview }: { targetMonth: string; preview: ShiftMonthPreview }) {
    const days = new Map<string, ShiftMonthPreview['occurrences']>();
    for (const occurrence of preview.occurrences) {
        const day = days.get(occurrence.day) ?? [];
        day.push(occurrence);
        days.set(occurrence.day, day);
    }
    const dates = [...days.keys()].sort();
    const [selected, setSelected] = useState(dates[0] ?? '');
    const daySection = useRef<HTMLDivElement>(null);
    const selectedDay = days.has(selected) ? selected : dates[0] ?? '';
    const daily = days.get(selectedDay) ?? [];
    return <Stack spacing={2}>
        <Box>
            <Typography component="p" variant="subtitle1" fontWeight={500}>展開予定の総シフト数： {preview.total} 件</Typography>
            <Typography variant="body2" color="text.secondary">
                ひな形から発生する候補です。展開前の確認であり、保存はまだ行っていません。
            </Typography>
        </Box>
        {preview.total === 0 ? (
            <Typography role="status">この月に展開するひな形の予定はありません。</Typography>
        ) : (
            <>
                <Typography variant="body2" color="text.secondary">開始日ごとの件数を選ぶと、予定の内容と時間を確認できます（日本時間）。</Typography>
                <Box sx={{ containerType: 'inline-size', minWidth: 0 }}>
                    <Box sx={{ display: 'grid', gap: 2, minWidth: 0, alignItems: 'start', gridTemplateColumns: 'minmax(0, 1fr)',
                        '@container (min-width: 54rem)': { gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)' } }}>
                        <Box component="section" aria-label="月間の展開候補">
                            <ShiftCalendarViewer monthPreview initialView="dayGridMonth" initialDate={targetMonth + '-01'}
                                headerToolbar={false} selectedEventId={selectedDay}
                                events={dates.map(day => ({ id: day, start: day, allDay: true, title: `${days.get(day)!.length}件` }))}
                                onEventMount={info => { info.el.setAttribute('aria-label', `${info.event.id}：展開候補${info.event.title}`); }}
                                onEventClick={info => {
                                    setSelected(info.event.id);
                                    // On a narrow screen, the daily list follows the calendar.
                                    // Reveal it only when needed; no new page or second selection.
                                    daySection.current?.scrollIntoView({ block: 'nearest' });
                                }} />
                        </Box>
                        <Box component="section" ref={daySection} aria-label="選択日の展開候補" sx={{ minWidth: 0 }}>
                            <Typography component="h3" variant="subtitle1" fontWeight={500}>
                                <span role="status">{selectedDay}　{daily.length}件</span>
                            </Typography>
                            <Stack component="ul" sx={{ listStyle: 'none', p: 0, m: 0, maxHeight: { md: '28rem' }, overflowY: 'auto' }}>
                                {daily.map(item => <Box component="li" key={item.key}
                                    sx={{ py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
                                    <Typography>{item.title || '（ひな形名なし）'}</Typography>
                                    <Typography variant="body2" color="text.secondary">
                                        {jstTime.format(new Date(item.startAt))} 〜 {item.isOvernight ? '翌日 ' : ''}{jstTime.format(new Date(item.endAt))}
                                        {item.isOvernight ? '（日またぎ夜勤）' : ''}
                                    </Typography>
                                </Box>)}
                            </Stack>
                        </Box>
                    </Box>
                </Box>
            </>
        )}
        <Box component="details" sx={{ borderTop: 1, borderColor: 'divider', py: 1.5 }}>
            <Typography component="summary" sx={{ cursor: 'pointer', minHeight: 44, alignContent: 'center' }}>ひな形ごとの生成予定内訳</Typography>
            <Stack spacing={1} sx={{ pt: 1 }}>
                {preview.details.map((d, index) => (
                    <Box key={index} sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 1 }}>
                        <Typography variant="body2">{d.title || '（ひな形名なし）'}</Typography>
                        <Stack direction="row" spacing={1} alignItems="center">
                            {d.isOvernight && <Typography component="span" variant="body2" color="text.secondary">日またぎ夜勤</Typography>}
                            <Typography variant="body2" color="text.secondary">{d.count} 件</Typography>
                        </Stack>
                    </Box>
                ))}
            </Stack>
        </Box>
        <Typography variant="body2" color="text.secondary">
            確定すると既存の未編集シフトは更新され、現場で編集済みの調整シフトは保護されます。新規・更新・スキップ・失敗の結果は確定後に表示します。
        </Typography>
    </Stack>;
}

export function ShiftMonthPreviewDialog({ open, targetMonth, onClose, onConfirm, previewDetails, mastersReady, reviewDates=[] }: DialogProps & {
    previewDetails: ShiftMonthPreview | null; mastersReady: boolean; reviewDates?:string[];
}) {
    const [reviewed,setReviewed]=useState(false);
    return (
        <AppDialog open={open} onClose={onClose} maxWidth="lg" title={`${targetMonth.slice(0, 4)}年${Number(targetMonth.slice(5))}月 シフト展開の確認`}
            actions={<><AppButton variant="text" intent="secondary" onClick={onClose}>閉じる</AppButton>
                <AppButton disabled={!mastersReady || !previewDetails || (reviewDates.length>0&&!reviewed)} onClick={onConfirm}>確定してカレンダーに展開</AppButton></>}>
            {reviewDates.length>0&&<Alert severity="warning" sx={{mb:2}}>
                例外・未確認日：{reviewDates.join('、')}。既存の月展開では、この日も通常のひな形が対象になる場合があります。この画面で展開後に個別調整してください。調整を行うまでは勤務表の反映完了ではありません。
                <FormControlLabel control={<Checkbox checked={reviewed} onChange={e=>setReviewed(e.target.checked)} />} label="対象日を確認し、展開結果を個別に調整することを確認しました" />
            </Alert>}
            {open && previewDetails && <ShiftMonthPreviewContent key={targetMonth} targetMonth={targetMonth} preview={previewDetails} />}
        </AppDialog>
    );
}
