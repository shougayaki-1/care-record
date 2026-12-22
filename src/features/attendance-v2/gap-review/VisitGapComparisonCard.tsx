import { EmptyState, SectionCard } from '@/components/ui/Layout';
import { Box, Stack, Typography } from '@/components/ui/mui';
import type { VisitGapQueueItem, VisitGapQueueView } from './readVisitGapExceptionQueue';

const time = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
  minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const proposal = {
  'travel-candidate': '移動の候補',
  'manual-candidate': '手動分類の候補',
  unclassified: '未分類',
} satisfies Record<VisitGapQueueItem['proposal'], string>;

/** Mount only within the authorized comparison surface. This read-only view
 * never queries data, approves intervals, modifies time, or exposes record IDs.
 */
export function VisitGapComparisonCard({ view, unavailableTitle, unavailableDetail }: Readonly<{
  view: VisitGapQueueView;
  unavailableTitle?: string;
  unavailableDetail?: string;
}>) {
  return (
    <SectionCard role="region" aria-label="訪問間の確認候補">
      <Typography component="h2" variant="h6">訪問間の確認候補</Typography>
      <Typography variant="body2" color="text.secondary">
        表示は比較用です。労働・休憩・移動の確定や給与計算には使いません。
      </Typography>
      {view.status === 'unavailable' ? (
        <EmptyState title={unavailableTitle ?? '比較できません'}
          description={unavailableDetail ?? '比較に必要な情報を確認できませんでした。'} />
      ) : view.items.length === 0 ? (
        <EmptyState title="確認対象の区間はありません" description="確認できた対象期間の比較結果です。" />
      ) : (
        <Stack component="ul" spacing={1.5} sx={{ mt: 1.5, mb: 0, pl: 2.5, minWidth: 0 }}>
          {view.items.map(item => (
            <Box component="li" key={item.key} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <Typography variant="body2">
                <time dateTime={new Date(item.startSecond * 1000).toISOString()}>{time.format(item.startSecond * 1000)}</time>
                〜<time dateTime={new Date(item.endSecond * 1000).toISOString()}>{time.format(item.endSecond * 1000)}</time>（日本時間）
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {proposal[item.proposal]} ／ {item.resolved ? '対応済み' : '要確認'}
              </Typography>
            </Box>
          ))}
        </Stack>
      )}
    </SectionCard>
  );
}
