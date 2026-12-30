import { EmptyState, SectionCard } from '@/components/ui/Layout';
import { Box, Stack, Typography } from '@/components/ui/mui';
import type { OwnVisitReference, VisitReferenceSpan } from './ownVisitReference';

const heldMessage = {
  'future': 'これからの日付の提供記録は照合できません。',
  'identity-unconfirmed': 'この日について本人の在籍・配属を確認できません。勤怠担当者へご確認ください。',
  'source-unconfirmed': 'この日の勤務の出典設定を確認できません。勤怠担当者へご確認ください。',
  'different-source': 'この日は勤務の出典に提供記録が選ばれていません。',
  'observation-unconfirmed': 'この日の提供記録を十分に照合できません。勤怠担当者へご確認ください。',
  'read-unconfirmed': '提供記録を読み取れなかったか、表示前に根拠が変わりました。日付を指定し直してください。',
} satisfies Record<Extract<OwnVisitReference, { state: 'held' }>['reason'], string>;

const pad = (value: number) => String(value).padStart(2, '0');
function clock(value: number): string {
  const seconds = value % 60;
  return pad(Math.floor(value / 3600)) + ':' + pad(Math.floor(value / 60) % 60) + (seconds ? ':' + pad(seconds) : '');
}
function duration(value: number): string {
  const hours = Math.floor(value / 3600), minutes = Math.floor(value / 60) % 60, seconds = value % 60;
  return (hours ? hours + '時間' : '') + (minutes ? minutes + '分' : '') + (seconds ? seconds + '秒' : '');
}

export function formatVisitSpan(start: number, end: number) {
  return clock(start) + '〜' + clock(end) + '（' + duration(end - start) + '）';
}

// The projection has already combined adjacent/overlapping ranges. Never sum raw visit lengths.
function intervalSummary(spans: readonly VisitReferenceSpan[]): string {
  return spans.length > 1
    ? `：${spans.length}区間・計${duration(spans.reduce((sum, [from, to]) => sum + to - from, 0))}`
    : '';
}

function SpanList({ spans }: { spans: readonly VisitReferenceSpan[] }) {
  return (
    <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 3 }}>
      {spans.map(([start, end], index) => (
        <Typography component="li" key={`${start}-${end}-${index}`}>{formatVisitSpan(start, end)}</Typography>
      ))}
    </Stack>
  );
}

export function OwnVisitReferencePanel({ view }: { view: OwnVisitReference }) {
  if (view.state === 'choose') return null;
  return (
    <SectionCard component="section" aria-labelledby="own-visit-reference-results">
      <Stack spacing={2}>
        <Typography component="h2" variant="h6" id="own-visit-reference-results">
          <time dateTime={view.workDate}>{view.workDate}</time> の照合結果（日本時間）
        </Typography>
        <Typography color="text.secondary">
          提供記録の承認を確認した参考情報です。勤務全体・実働・休憩・移動・給与は確定しません。
        </Typography>
        {view.state === 'held' ? (
          <EmptyState title="この日は照合できません" description={heldMessage[view.reason]} />
        ) : (
          <>
            {view.incomplete && <Typography role="status" color="text.secondary">
              承認などの根拠を確認できない記録があります。確認できた分だけを示し、記録間隔の表示は保留します。
            </Typography>}
            {view.visits.length === 0 ? (
              <EmptyState title="表示できる提供時間帯はありません"
                description="確認できた提供記録がない状態です。訪問なし・非勤務・実働0時間ではありません。" />
            ) : (
              <>
                <Stack spacing={1}>
                  <Typography component="h3" variant="subtitle1">承認が確認できた提供時間帯</Typography>
                  <Typography>重複を除いた提供記録の時間（参考）：{duration(view.documentedSeconds)}</Typography>
                  {view.visits.length <= 4 ? <SpanList spans={view.visits} /> : (
                    <Box key={view.workDate} component="details">
                      <Box component="summary" sx={{ cursor: 'pointer', py: 1, minHeight: 44 }}>
                        提供記録{view.visits.length}件の時間帯
                      </Box>
                      <SpanList spans={view.visits} />
                    </Box>
                  )}
                </Stack>
                {view.overlaps.length > 0 && (
                  <Stack spacing={1}>
                    <Typography component="h3" variant="subtitle1">提供記録が重なる時間帯{intervalSummary(view.overlaps)}</Typography>
                    <SpanList spans={view.overlaps} />
                    <Typography color="text.secondary">重なる時間は上の提供時間に含まれます。二重登録とは限りません。</Typography>
                  </Stack>
                )}
                {!view.incomplete && (
                  <Stack spacing={1}>
                    <Typography component="h3" variant="subtitle1">表示した記録の間隔（未分類）{intervalSummary(view.gaps)}</Typography>
                    {view.gaps.length > 0
                      ? <SpanList spans={view.gaps} />
                      : <Typography color="text.secondary">表示中の記録には、比較できる間隔がありません。</Typography>}
                    <Typography color="text.secondary">
                      この間隔が休憩・移動・勤務のどれにあたるかは判断していません。必要に応じて勤怠担当者へご確認ください。
                    </Typography>
                  </Stack>
                )}
              </>
            )}
          </>
        )}
      </Stack>
    </SectionCard>
  );
}
