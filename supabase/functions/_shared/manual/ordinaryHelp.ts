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

/** Public guidance; these are real business actions, not synthetic practice drills. */
export const mcpWorkflowGuides = [
  {
    schemaVersion: 1, id: 'client-assignment-help', title: '担当スタッフと通常交通費を変更する',
    summary: '利用者の担当と訪問1回あたりの通常交通費を確認し、必要な変更だけを保存します。',
    audience: '管理者', category: '利用者管理', screenIds: ['clients.settings'], availability: 'public-guide',
    keywords: ['担当スタッフの交通費を変更したい', 'AIの担当候補を確認', '交通費', '担当スタッフ', '担当割当', '通常交通費', '担当者を追加したい'],
    steps: [
      { id: 1, title: '対象の利用者を選ぶ', description: '利用者管理から対象の詳細を開き、「担当スタッフ」を選びます。担当を変更する権限が必要です。通常交通費の空欄と0円は異なり、その日の提供記録とは別です。', keywords: ['利用者の担当を変更', '通常交通費の設定先'] },
      { id: 2, title: '担当や交通費を変更する', description: '少数の変更は画面で担当と交通費を直接編集します。複数の設定案をAIで比較したいときは、対象画面の「AIの担当候補を確認」で比較用の現在値を確認・コピーします。外部AIに提供できる情報だけを本人が選んで共有してください。', keywords: ['担当候補JSON', '担当比較用の現在値'] },
      { id: 3, title: '差分を確認して保存する', description: 'AI候補は貼り付け、差分を確認して未保存の設定に反映します。対象、全担当、交通費を確認して通常の保存を行います。取得できない担当や変更後の基点が一致しない場合は保存を保留し、現在値を取得し直します。', keywords: ['担当候補の保存', '担当全件を再確認'] },
    ],
    faq: [{ question: 'AI候補を反映したら設定は変更済みですか？', answer: 'いいえ。通常の保存操作が成功するまでは変更されません。MCPから担当・交通費の現在値を直接取得する機能はありません。' }],
    relatedIds: ['work-payroll-setting-help'],
  },
  {
    schemaVersion: 1, id: 'account-role-help', title: 'アカウントのロールを変更する',
    summary: '職員名簿の職員とログインアカウントを区別し、対象アカウントへ通常ロールを付与・解除します。',
    audience: '管理者', category: 'アカウント管理', screenIds: ['accounts.list'], availability: 'public-guide',
    keywords: ['職員のロールを変更したい', 'ロールを変更', 'アカウントの権限', 'ロールの付与', 'ロールの解除', 'AIのロール候補を確認'],
    steps: [
      { id: 1, title: '対象のアカウントと権限を確認する', description: '職員・アカウント管理のアカウントから、対象の権限変更を開きます。名簿の職員IDとアカウントIDは異なります。ロールの権限内容は閲覧権限がある場合にロール詳細で確認してください。', keywords: ['ロールの設定先', '権限の内容'] },
      { id: 2, title: '変更するロールを選ぶ', description: '単純な増減は既存の選択ボタンで直接行います。AIで比較する場合は「AIのロール候補を確認」から対象の現在ロールと変更対象の比較情報を確認・コピーします。オーナー、自分自身、危険ロールは候補反映の対象外です。', keywords: ['ロール候補JSON', 'ロール比較用の現在値'] },
      { id: 3, title: '差分と権限内容を確認して保存する', description: '候補は通常のロール選択に反映するだけです。対象アカウントと追加・解除するロールを目視し、変更を保存します。結果が不明な場合はアカウント一覧を再取得します。', keywords: ['ロール候補の保存', 'ロール変更の結果'] },
    ],
    faq: [{ question: 'AIが管理者権限を自動で付与できますか？', answer: 'できません。既存の正式操作と権限検証が必要です。勤怠・給与の担当権限は通常ロールとは別に管理します。' }],
    relatedIds: ['work-payroll-setting-help'],
  },
  {
    schemaVersion: 1, id: 'business-alert-help', title: '業務通知の頻度と内容を変更する',
    summary: '本人の未承認記録・未割当シフト通知を、毎日・毎週・停止から選びます。',
    audience: '全員', category: '基本操作', screenIds: ['profile.business-alerts'], availability: 'public-guide',
    keywords: ['未承認記録を毎週通知したい', '業務通知', '通知設定を変更', '通知を停止したい', '未割当シフトの通知', '業務通知を毎週受け取る'],
    steps: [
      { id: 1, title: '本人の通知設定を開く', description: '対象事業所のプロフィールで「業務通知の設定」を開きます。受け取りの有無、通知する内容、頻度を確認できます。', keywords: ['通知設定の場所', '通知頻度'] },
      { id: 2, title: '内容・頻度・停止を設定する', description: '未承認記録や未割当シフトを選んで毎日または毎週にします。停止する場合は受け取りをオフにします。単純な変更は直接入力して「通知設定を保存」を選びます。複数条件の比較案はAI候補から反映できます。', keywords: ['通知の毎週設定', '通知の停止'] },
      { id: 3, title: '保存結果を確認する', description: '現在の本人設定を再確認し、保存した値と一致するか確認します。設定状態は配信成功やAIの定期点検への同意を意味しません。', keywords: ['通知設定の結果', '通知の配信確認'] },
    ],
    faq: [{ question: '設定を有効にしたら必ず配信されますか？', answer: '配信には現在の受信権限と環境運用の条件が必要です。設定の読取や変更候補では配信成功を確認できません。' }],
    relatedIds: ['notification-dot'],
  },
  {
    schemaVersion: 1, id: 'payroll-release-help', title: '確定した給与明細を本人に公開する',
    summary: '対象職員・給与期間の確定状態を確認し、公開操作を既存の給与管理で行います。',
    audience: '管理者', category: '勤怠・給与', screenIds: ['attendance.payroll'], availability: 'public-guide',
    keywords: ['給与明細を公開したい', '給与明細の公開', '給与を本人公開', '給与の公開方法', '給与明細を公開する'],
    steps: [
      { id: 1, title: '給与管理で対象を選ぶ', description: '対象事業所の給与管理で職員・契約・締め期間を選択し、給与が確定済みか確認します。確認・確定・本人公開は別操作です。給与閲覧権限だけで公開できるとは限りません。', keywords: ['公開する職員を選ぶ', '給与確定状態'] },
      { id: 2, title: '本人公開を行う', description: '給与詳細で対象と確定版を確認し、正式な本人公開操作を行います。AIの準備案だけでは公開されません。', keywords: ['給与公開操作', '本人公開の確認'] },
      { id: 3, title: '公開と結果を確認する', description: '同じ職員・契約・期間の公開状態を確認します。明細の公開と支給、CSVの発行・端末への保存は別です。MCPで照会する場合は対象を固定した既存の照会許可が必要です。', keywords: ['給与公開結果', '給与の公開状態'] },
    ],
    faq: [{ question: '公開できないときは？', answer: '現在の給与確定版、公開可否、対象期間・権限を正規画面で確認します。取得できない状態を未確定と推定しません。' }],
    relatedIds: ['work-payroll-setting-help'],
  },
] as const satisfies readonly Guide[];
