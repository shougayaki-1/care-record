// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore Deno requires explicit TypeScript extensions
import type { Guide } from './catalog.ts';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore Deno requires explicit TypeScript extensions
import { ordinaryHelpGuides } from './ordinaryHelp.ts';

type ReadChoice = Readonly<{
  label: string;
  feedback: string;
  after?: readonly string[];
  complete: boolean;
}>;
type ReadStep = Guide['steps'][number] & Readonly<{
  prompt: string;
  before: readonly string[];
  choices: readonly ReadChoice[];
}>;
type ReadGuide = Omit<Guide, 'steps'> & { steps: readonly ReadStep[] };

// Authored, fictional examples. No employee, tenant, date parameter or application record is read.
const holidayRows = ['12月18日　事前振替（原日）', '12月21日　事前振替（変更先）'];
const allHolidayRows = ['12月17日　振替・代休の表示なし', ...holidayRows];
const planRows = ['追加された時間帯：17:00〜18:00', '予定から外れた時間帯：08:00〜09:00'];

const actualRows = ['確認できた日だけの小計：6時間', '承認待ちの提出時間：2時間（1日）', '12月8日　確認済み', '12月9日　承認待ち'];
const leaveRows = ['休暇日：12月18日　差戻し・要対応　申請対応期限：12月10日', '休暇日：12月21日　差戻し・要対応　申請対応期限：12月14日'];
const closureRows = ['対象月：2026年11月', '前回の締め記録あり', '現在：再締めを待っています'];

export const historyDayDrill: ReadGuide = {
  schemaVersion: 1, id: 'history-day', title: '自分の履歴から特定の日の記録を探す',
  summary: '日付で絞り込むか、カレンダーで当日の件数を見ます。',
  audience: '全員', category: '提供記録', screenIds: ['history.list'], availability: 'public-guide',
  keywords: ['自分の履歴を日付で探したい', '履歴カレンダーの見方', 'ある日の記録を確認したい'],
  steps: [
    { id: 1, title: '履歴のリストを日付で絞る', description: '「記録」の「自分の履歴」を開き、「リスト」の「日付絞り込み」で確認したい日を選びます。', keywords: ['日付絞り込み', '履歴の日付指定'],
      prompt: '12月9日の履歴を選びましょう。', before: ['日付絞り込み：すべて', '12月8日　1件', '12月9日　2件'],
      choices: [
        { label: '12月8日', after: ['12月8日　1件'], feedback: '8日の一覧です。日付を9日に合わせましょう。', complete: false },
        { label: '12月9日', after: ['12月9日　2件'], feedback: '9日の履歴が2件あります。', complete: true },
      ] },
    { id: 2, title: '履歴のカレンダーから日付を選ぶ', description: '「カレンダー」に切り替え、必要なら「前の月」「次の月」で年月を合わせ、日付を選びます。', keywords: ['履歴の月を切り替える'],
      prompt: 'カレンダーでも同じ12月9日を選んでください。', before: ['2026年12月　カレンダー'],
      choices: [
        { label: '9日', after: ['12月9日　2件', '09:00　記録A', '14:00　記録B'], feedback: '9日の一覧を表示しました。', complete: true },
        { label: '10日', after: ['12月10日　0件'], feedback: '10日の表示です。9日の欄を選んでください。', complete: false },
      ] },
    { id: 3, title: 'その日の件数と一覧を確認する', description: 'カレンダーの下に表示される日付・件数と一覧を見比べます。別の日を確認する場合は日付を選び直します。', keywords: ['その日の記録件数'],
      prompt: '12月9日の一覧にある記録は何件ですか？', before: ['12月9日　2件', '09:00　記録A', '14:00　記録B'],
      choices: [
        { label: '1件', feedback: '午前と午後に1件ずつあります。両方を数えましょう。', complete: false },
        { label: '2件', feedback: '一覧の2行と12月9日の件数が一致します。', complete: true },
      ] },
  ],
  faq: [{ question: '記録がありませんと表示されます', answer: '選んだ年月日を確認します。画面に表示されない理由を、この表示だけで判断しないでください。' }],
  relatedIds: ['past'],
};

export const readOnlyDrills: readonly ReadGuide[] = [
  {
    schemaVersion: 1, id: 'holiday', title: '振替・代休を確認する',
    summary: '架空の休日暦で、休日の区分と絞り込みの見方を練習します。',
    audience: 'スタッフ', category: '勤怠の見方', screenIds: ['manual.practice'], availability: 'public-guide',
    keywords: ['休日カレンダー', '個人の休日暦', '振替休日の見方', '振休', '代休の見方'],
    steps: [
      { id: 1, title: '個人の休日暦を開く', description: '対象月を確認します。練習の「この月の確認」から休日暦を開きます。', keywords: ['休日暦の入口'],
        prompt: '12月の休日区分が載っている表示を開いてください。', before: ['この月の確認：2026年12月'],
        choices: [{ label: '個人の休日暦を開く', after: allHolidayRows, feedback: '12月の休日暦を開きました。ここでは3日分だけを例示しています。', complete: true }] },
      { id: 2, title: '振替・代休を選ぶ', description: '「振替・代休」で、該当する日だけを表示します。', keywords: ['休日の絞り込み'],
        prompt: '振替・代休の表示がある日だけに絞ってください。', before: allHolidayRows,
        choices: [
          { label: '全日（3日）', after: allHolidayRows, feedback: '例示した3日をすべて表示しています。', complete: false },
          { label: '振替・代休（2日）', after: holidayRows, feedback: '該当する2日を表示しています。元の休日暦は変わりません。', complete: true },
        ] },
      { id: 3, title: '原日と変更先を読み分ける', description: '「原日」と「変更先」はそれぞれの日の区分です。この表示から日付の組み合わせは判断できません。', keywords: ['原日', '変更先'],
        prompt: '「変更先」と表示されているのはどちらの日ですか？', before: holidayRows,
        choices: [
          { label: '12月18日', feedback: '18日の表示は「原日」です。もう一方の日の表示を確認してください。', complete: false },
          { label: '12月21日', feedback: '21日の表示は「変更先」です。2日が対になっていることを示す表示ではありません。', complete: true },
        ] },
    ],
    faq: [{ question: 'この2日が対になっていると分かりますか？', answer: 'いいえ。各日に出るのは原日・変更先という区分で、対になる日付は表示されません。' }],
    relatedIds: ['plan', 'shift-month'],
  },
  {
    schemaVersion: 1, id: 'plan', title: '確定した勤務予定の変更を調べる',
    summary: '架空の予定を使い、最初の確定版から変わった日の時間帯を読み比べます。',
    audience: 'スタッフ', category: '勤怠の見方', screenIds: ['manual.practice'], availability: 'public-guide',
    keywords: ['確定シフトの変更履歴', '勤務予定が変わった', '確定した予定を比べる'],
    steps: [
      { id: 1, title: '確定済み勤務予定を開く', description: '対象月を確認し、練習の「この月の確認」から確定済み勤務予定を開きます。', keywords: ['勤務予定の入口'],
        prompt: '12月の確定済み勤務予定を開いてください。', before: ['この月の確認：2026年12月'],
        choices: [{ label: '確定済み勤務予定を開く', after: ['最初の確定版から変更のある日（1日）', '18日・時間帯を変更'], feedback: 'この例では変更のある日が1日あります。', complete: true }] },
      { id: 2, title: '変更のある日を選ぶ', description: '「最初の確定版から変更のある日」から日付を選びます。', keywords: ['変更のある日'],
        prompt: '変更のある日の詳細を表示してください。ここで日付を選んでも予定は変わりません。', before: ['最初の確定版から変更のある日（1日）'],
        choices: [{ label: '18日・時間帯を変更', after: ['12月18日　最初の確定版からの変更', ...planRows], feedback: '18日の変更内容を表示しました。予定を書き換える操作ではありません。', complete: true }] },
      { id: 3, title: '追加と削除を見比べる', description: '「追加された時間帯」と「予定から外れた時間帯」を見比べます。これは予定の差で、働いた時間の記録ではありません。', keywords: ['追加された時間帯', '予定から外れた時間帯'],
        prompt: '最初の版にあって、いまの予定からは外れたのはどの時間帯ですか？', before: planRows,
        choices: [
          { label: '17:00〜18:00', feedback: 'その時間帯は追加分です。「予定から外れた時間帯」の行を確認してください。', complete: false },
          { label: '08:00〜09:00', feedback: '08:00〜09:00が予定から外れ、17:00〜18:00が追加されています。', complete: true },
        ] },
    ],
    faq: [{ question: 'この表示で実際に働いた時間が分かりますか？', answer: '分かりません。この表示は最初の確定版と現在の勤務予定の差を示します。' }],
    relatedIds: ['holiday', 'shift'],
  },
  {
    schemaVersion: 1, id: 'actual', title: '実働の小計に含まれない日を探す',
    summary: '架空の月の内訳で、確認できた時間と承認待ちの時間を見分けます。',
    audience: 'スタッフ', category: '勤怠の見方', screenIds: ['manual.practice'], availability: 'public-guide',
    keywords: ['実働が合わない', '実働が少ない', '勤務時間が反映されない', '実働に含まれない日を確認する'],
    steps: [
      { id: 1, title: '確認済み実働を開く', description: '練習用の「この月の確認」で、対象月を見て実働の内訳を開きます。', keywords: ['実働の入口'],
        prompt: '12月に働いた時間の内訳はどちらですか？', before: ['この月の確認：2026年12月'],
        choices: [
          { label: '確定済み勤務予定を開く', feedback: '予定は働く前の時間割です。実働の方を選びましょう。', complete: false },
          { label: '確認済み実働を開く', after: actualRows, feedback: '小計と承認待ちの提出時間が別々に表示されます。', complete: true },
        ] },
      { id: 2, title: '承認待ちの日を選ぶ', description: '「月の実働」で小計と「承認待ちの提出時間」を見比べ、日付ごとの表示を確認します。', keywords: ['承認待ちの提出時間', '月の実働'],
        prompt: 'まだ小計に入っていない日の内訳を開いてください。', before: actualRows,
        choices: [
          { label: '12月8日', feedback: '8日は確認できた日です。「承認待ち」の日付を見てください。', complete: false },
          { label: '12月9日', after: ['12月9日　承認待ち（本人の提出値）：2時間'], feedback: '9日の2時間は本人の提出値です。', complete: true },
        ] },
      { id: 3, title: '日ごとの内訳を読む', description: '「承認待ち（本人の提出値）」は確認できた日だけの小計に含まれていません。', keywords: ['本人の提出値', '実働の内訳'],
        prompt: '画面の「確認できた日だけの小計」は何時間ですか？', before: [actualRows[0], '12月9日　承認待ち（本人の提出値）：2時間'],
        choices: [
          { label: '6時間', feedback: '小計は6時間です。承認待ちの2時間は別に表示されています。', complete: true },
          { label: '8時間', feedback: '承認待ちの2時間まで加えています。小計の行を見直しましょう。', complete: false },
        ] },
    ],
    faq: [{ question: '未確認の日は0時間ですか？', answer: '未確認の日と「非勤務確認済み：0時間」の日は区別します。未確認の表示から勤務時間は分かりません。' }],
    relatedIds: ['plan', 'closure'],
  },
  {
    schemaVersion: 1, id: 'leave', title: '休暇申請の期限を調べる',
    summary: '架空の一覧で、休暇を取る日と申請手続きの期限を区別します。',
    audience: 'スタッフ', category: '勤怠の見方', screenIds: ['manual.practice'], availability: 'public-guide',
    keywords: ['差し戻された休暇申請の期限を調べる', '休暇の期限がわからない', '有休の申請はいつまで'],
    steps: [
      { id: 1, title: '休暇申請の確認を開く', description: '見本の対象月を確かめ、休暇申請の一覧を表示します。', keywords: ['休暇申請の一覧'],
        prompt: '12月の休暇申請の見本を開いてください。', before: ['対象月：2026年12月'],
        choices: [{ label: '休暇申請の確認', after: ['確認待ち：1件', '差戻し・要対応：2件'], feedback: '状態別に件数を確認できます。', complete: true }] },
      { id: 2, title: '差戻しに絞る', description: '「差戻し・要対応」を選ぶと、対応期限の早い順に確認できます。', keywords: ['差戻し・要対応', '差し戻しの一覧'],
        prompt: '対応期限を見たい2件だけを表示してください。', before: ['確認待ち：1件', '差戻し・要対応：2件'],
        choices: [
          { label: 'すべて', after: ['休暇日：12月15日　確認待ち', ...leaveRows], feedback: '確認待ちも含んでいます。状態で絞りましょう。', complete: false },
          { label: '差戻し・要対応', after: leaveRows, feedback: '先に期限が来るのは12月18日の休暇分です。', complete: true },
        ] },
      { id: 3, title: '申請対応期限を読む', description: '「申請対応期限」は手続きの期限です。休暇日と取り違えないようにします。', keywords: ['申請対応期限', '期限未設定'],
        prompt: '12月18日の休暇分の申請対応期限はいつですか？', before: leaveRows,
        choices: [
          { label: '12月10日', feedback: '12月10日が申請対応期限です。休暇日は12月18日です。', complete: true },
          { label: '12月18日', feedback: 'それは休暇日です。同じ行の「申請対応期限」を探しましょう。', complete: false },
        ] },
    ],
    faq: [{ question: '期限が未設定のときは？', answer: '期限を推測せず、担当者に確認してください。期限を過ぎている場合も同様です。' }],
    relatedIds: ['holiday'],
  },
  {
    schemaVersion: 1, id: 'closure', title: '先月の勤怠の締め状態を確認する',
    summary: '架空の例で、前回の締め記録と現在の状態を読み分けます。',
    audience: 'スタッフ', category: '勤怠の見方', screenIds: ['manual.practice'], availability: 'public-guide',
    keywords: ['先月の勤怠が締まったか確認する', '月締めの状態を確認する', '締まってる', '締めたか'],
    steps: [
      { id: 1, title: '前の月に切り替える', description: '練習では12月の表示から11月に移動し、対象月を確認します。', keywords: ['先月の勤怠'],
        prompt: '2026年11月を表示してください。', before: ['対象月：2026年12月'],
        choices: [
          { label: '前の月', after: ['対象月：2026年11月'], feedback: '11月に切り替わりました。', complete: true },
          { label: '今月', feedback: 'この見本の今月は12月です。1か月前を選びましょう。', complete: false },
        ] },
      { id: 2, title: '月締めの状態を開く', description: '対象月の「この月の確認」で、月締めの状態を表示します。', keywords: ['勤怠の締め記録'],
        prompt: '11月の締めについて、今の状態を確認してください。', before: ['この月の確認：2026年11月'],
        choices: [{ label: '月締めの状態を開く', after: closureRows, feedback: '前回の記録と現在の表示を見比べましょう。', complete: true }] },
      { id: 3, title: '締めの状態を読む', description: '「再締めを待っています」は締めが解除された状態です。前回の記録は現在の確定版ではありません。', keywords: ['再締めを待っています', '締めが解除された'],
        prompt: '11月の現在の状態はどちらですか？', before: closureRows,
        choices: [
          { label: '前回の締めが今も有効', feedback: '記録が残っていても現在の状態は変わります。「現在」の行を見ましょう。', complete: false },
          { label: '再締め待ち', feedback: '前回の記録はありますが、現在の締めは解除されています。', complete: true },
        ] },
    ],
    faq: [{ question: '締めが確認できない月は勤務がなかったのですか？', answer: 'この表示だけでは勤務の有無は分かりません。勤怠の締めから給与や請求の確定状況も判断できません。' }],
    relatedIds: ['actual', 'holiday'],
  },
];

// These six practice scenes supplement existing articles; they do not create a second
// catalog entry or change any shared ids. The canonical article copy remains in ordinaryHelp.ts.
type HelpId = typeof ordinaryHelpGuides[number]['id'];
type ReadScene = Pick<ReadStep, 'prompt' | 'before' | 'choices'>;
type HelpScenes = { [K in HelpId]: { [N in Extract<typeof ordinaryHelpGuides[number], { id: K }>['steps'][number]['id']]: ReadScene } };
const ordinaryScenes = {
  'notification-dot': {
    1: { prompt: 'ベルに点があります。この表示から分かるのはどちらですか？',
      before: ['通知ベル：点あり', '読み上げ名：通知（未読2件）'],
      choices: [
        { label: '未読の通知がある', feedback: '点は未読がある目印です。読み上げ名では件数も分かります。', complete: true },
        { label: 'すべての業務が完了した', feedback: '点はお知らせを読んだかどうかの印です。業務の結果は示しません。', complete: false },
      ] },
    2: { prompt: '本文を読んでいないと表示されている行を選んでください。',
      before: ['お知らせ A：既読', 'お知らせ B：未読'],
      choices: [
        { label: 'お知らせ A', feedback: 'Aの表示は「既読」です。もう一方の行を見てください。', complete: false },
        { label: 'お知らせ B', feedback: 'Bには「未読」と書かれています。この練習で通知の既読状態は変わりません。', complete: true },
      ] },
  },
  'internal-work-month': {
    1: { prompt: '会議や研修の時間を見たいとき、どの見出しを読みますか？',
      before: ['自分の内勤履歴', '自分のシフト'],
      choices: [
        { label: '自分のシフト', feedback: 'シフトは予定です。実績を読むには内勤の履歴を探します。', complete: false },
        { label: '自分の内勤履歴', after: ['自分の内勤履歴', '2026年12月：研修　10:00〜11:00'], feedback: 'この例には、選んだ月の研修の行があります。', complete: true },
      ] },
    2: { prompt: 'この月に表示対象の実績がないと明示している例を選んでください。',
      before: ['表示例 A：読み込み中...', '表示例 B：内勤実績の取得に失敗しました', '表示例 C：この月の内勤実績はありません'],
      choices: [
        { label: '例 A', feedback: '読み込みが終わっていないので件数はまだ分かりません。', complete: false },
        { label: '例 B', feedback: '取得の失敗を0件とは扱えません。', complete: false },
        { label: '例 C', feedback: 'Cだけが「この月の内勤実績はありません」と明示しています。', complete: true },
      ] },
  },
  'overnight-notation': {
    1: { prompt: '「翌09:00」はいつを指しますか？', before: ['4月30日の予定　22:00–翌09:00'],
      choices: [
        { label: '開始日の朝9時', feedback: '「翌」は開始日と同じ日ではありません。', complete: false },
        { label: '開始日の次の日の朝9時', feedback: 'はい。「翌」はカレンダー上で次の日のことです。', complete: true },
      ] },
    2: { prompt: 'この予定の終了日を選んでください。', before: ['4月30日（開始日）', '22:00–翌09:00'],
      choices: [
        { label: '4月30日', feedback: 'それは開始日です。4月の最終日の次の日を考えます。', complete: false },
        { label: '5月1日', feedback: 'この例の終了は5月1日9時です。この表示は勤務実績の集計方法を示しません。', complete: true },
      ] },
  },
} as const satisfies HelpScenes;

export function getReadOnlyDrillStep(id: string, stepId: number): ReadScene | undefined {
  if (id === historyDayDrill.id) return historyDayDrill.steps.find(step => step.id === stepId);
  // Only publish a scene if its id and step are still in the ordinary public catalog.
  const article = ordinaryHelpGuides.find(guide => guide.id === id);
  const step = article?.steps.find(candidate => candidate.id === stepId);
  if (article && step) return ordinaryScenes[article.id][step.id];
  return readOnlyDrills.find(guide => guide.id === id)?.steps.find(candidate => candidate.id === stepId);
}
