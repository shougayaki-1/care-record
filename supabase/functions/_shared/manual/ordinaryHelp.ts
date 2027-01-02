// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore Deno requires explicit TypeScript extensions
import type { Guide } from './catalog.ts';

/** Published handbook copy only. Keep ids and step numbers stable for bookmarks. */
export const ordinaryHelpGuides = [
  {
    schemaVersion: 1, id: 'notification-dot', title: '通知ベルの点と「未読」の意味',
    summary: 'ベルの印は未読の通知がある目印です。通知を読んだかどうかと、業務が終わったかどうかは別です。',
    audience: '全員', category: '基本操作', screenIds: ['layout.navigation'], availability: 'public-guide',
    keywords: ['通知の赤い点', 'ベルに点がついている', '通知マークの意味', '通知バッジ'],
    steps: [
      { id: 1, title: 'ベルの印を見る', description: '上部バーのベルに点が付くのは、未読の通知があるときです。読み上げでは「通知（未読○件）」のように件数も分かります。', keywords: ['ベルの点', '未読件数'] },
      { id: 2, title: '一覧では「既読」「未読」の文字を見る', description: '通知一覧では、通知ごとに「既読」または「未読」と書かれています。「既読」はそのお知らせについての表示で、業務の完了を表しません。', keywords: ['通知の既読とは', '既読と未読の違い', '色に頼らない通知の見分け方'] },
    ],
    faq: [{ question: 'ベルの点は通知の件数ですか？', answer: '画面の点は未読があることを示す印です。点そのものは数字ではありません。' }],
    relatedIds: ['screen-navigation'],
  },
  {
    schemaVersion: 1, id: 'internal-work-month', title: '自分の内勤履歴を月ごとに見る',
    summary: '会議や研修など、利用者に結び付かない勤務の履歴を、見たい月に合わせて読みます。',
    audience: 'スタッフ', category: '内勤', screenIds: ['internal-work.history'], availability: 'public-guide',
    keywords: ['研修の履歴を見たい', '事務作業の実績はどこ', '内勤履歴を見たい', '内勤とは'],
    steps: [
      { id: 1, title: '内勤の履歴を見つける', description: '「内勤を記録」画面で「自分の内勤履歴」または「内勤履歴」の見出しを探します。ここで見るのは、会議や研修、事務作業などの勤務です。', keywords: ['自分の内勤履歴', '訪問以外の勤務'] },
      { id: 2, title: '対象の年月と勤務時間を確認する', description: '履歴の見出しのそばにある年月を選びます。一覧が表示されたら、業務名の下にある時間帯を読みます。', keywords: ['内勤の対象月', '内勤の時間帯はどこ', '先月の内勤を見たい'] },
    ],
    faq: [{ question: '空欄ならその月の内勤はゼロですか？', answer: '「読み込み中...」やエラーは、0件という意味ではありません。選んだ年月と、「この月の内勤実績はありません」という表示を区別してください。' }],
    relatedIds: ['history-day'],
  },
  {
    schemaVersion: 1, id: 'overnight-notation', title: '夜勤の予定にある「翌09:00」の意味',
    summary: '夜勤の時刻に付く「翌」は、開始日から見た翌日を指します。',
    audience: '全員', category: 'シフト', screenIds: ['shifts.my'], availability: 'public-guide',
    keywords: ['翌の意味', '日をまたぐ夜勤', '日跨ぎ夜勤', '夜勤の日付の見方'],
    steps: [
      { id: 1, title: '「翌」の付いた終了時刻を見る', description: 'マニュアルの例「22:00-翌09:00」は、開始日の夜10時から次の日の朝9時までの予定です。同じ日の朝9時を指す表記ではありません。', keywords: ['翌09:00', '翌朝とは', '夜勤の終了日はいつ'] },
      { id: 2, title: '開始日と翌日を日付で読み分ける', description: 'たとえば4月30日が開始日なら「翌09:00」は5月1日午前9時です。変わるのは例のカレンダー日付で、勤務集計の扱いをこの表記だけで判断するものではありません。', keywords: ['月末の翌日', '翌日は何月何日', '月をまたぐ時刻の読み方'] },
    ],
    faq: [{ question: '「翌」は勤務が二つあるという意味ですか？', answer: 'いいえ。この表記が示すのは、終了時刻が次の日になるということです。' }],
    relatedIds: ['shift-view', 'shift-month'],
  },
] as const satisfies readonly Guide[];
