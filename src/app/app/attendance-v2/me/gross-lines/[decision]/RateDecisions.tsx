import { Box, Stack, Typography } from '@/components/ui/mui';
import { labels, type Selection } from './rateSelection';

const methods = {
  'high-rate': '同じ時間帯では高い単価を採用',
  'duty-priority': '同じ時間帯では業務の優先順位を使用',
  'manager-review': '重複する時間は管理者が確認',
  'base-plus-allowance': '基本給と手当の併給を許可',
};
const layers = ['雇用主', '事業所', 'グループ', '職員'];
const items = ['基本給', '資格手当', '訪問', '時間外', '夜勤', '交通費'];
export function RateDecisions({ data }: { data: Selection }) {
  return <Stack spacing={1}>
    <Typography variant="h6" component="h2">単価と重複の判定</Typography>
    <Typography>支給マスター第{data.master}版。{methods[data.mode]}。重複による除外 {data.discarded}件。</Typography>
    <Typography>原値は秒単位。時間の切り捨てなし。{data.rounding === 'none' ? '金額の丸めなし。' : '合計時に限り円未満を切り上げ。'}</Typography>
    <Typography>賃金 {data.wages.toLocaleString('ja-JP')}円　費用 {data.expenses.toLocaleString('ja-JP')}円</Typography>
    <Typography>適用する単価は、範囲がより具体的な規程を優先し、同じ範囲では優先順位の高い規程を採用します。</Typography>
    {items.map((label, index) => {
      const group = data.entries.filter(e => e.item === index + 1).sort((a, b) => a.sourceNo - b.sourceNo);
      if (!group.length) return null;
      return <Box component="details" key={label}>
        <Box component="summary" sx={{ cursor: 'pointer', py: 1 }}>{label}の判定根拠　{group.length}件</Box>
        <Stack spacing={1} sx={{ pl: 1, overflowWrap: 'anywhere' }}>
          {group.map(e => <Stack key={e.sourceNo}>
            <Typography>{e.day}　出典 {e.sourceNo}　{e.no && label + ' ' + e.no}　{e.yen.toLocaleString('ja-JP')}円</Typography>
            {e.supplied ? <Typography>外部資料の確認額</Typography> : <>
              <Typography>内部算定　候補 {e.candidates}件　採用規程 {e.rules.join('・')}　{e.layer !== null && layers[e.layer]}　優先順位 {e.priority}</Typography>
              {e.seconds && <Typography>対象の実働 {e.seconds.toLocaleString('ja-JP')}秒</Typography>}
              {!!e.conditions.length && <Typography>照合した条件　{e.conditions.map(k => labels[k]).join('・')}</Typography>}
            </>}
          </Stack>)}
        </Stack>
      </Box>;
    })}
  </Stack>;
}
