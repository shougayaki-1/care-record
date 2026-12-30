# 公開操作ガイドの対応表（#723、通常閲覧の候補）

比較した正本：製品 main `f1aa3e39`、先行ローカル候補 `f38d8a13`、[#723](https://github.com/shougayaki-1/care-record/issues/723)、[#726 の固定台本 `44654e71`](https://github.com/shougayaki-1/care-record/blob/44654e71bb558e00001c16531398536bc386bfc6/docs/mocks/manual-v2/guide/guides.js)。以下はローカル候補の範囲。公開資料の記事があること・合成練習を用意したこと・実機能を運用できることは別。実際の勤怠V2は既定OFF。本表は全製品ルートの正式な提供判定ではない。

## 固定モック台本：18本・60手順

`a…b` は1始まりの固定手順番号。練習済の行は候補内で「/manual#ID/番号」へ直接移動できる。保留行のIDは公開検索に含めない。保留はこの担当の範囲を示し、製品が未実装という意味ではない。

| ID | 番号 | 題材／対象者 | 公開ガイド候補の状態と根拠 |
|---|---:|---|---|
| break | 1…4 | 休憩の訂正／スタッフ | 保留：勤務内容の訂正・提出 |
| correct | 1…4 | 提出済みの勤務訂正／スタッフ | 保留：勤務訂正フロー |
| first | 1…5 | 初回の勤務入力／スタッフ | 保留：勤務の入力・提出 |
| withdraw | 1…3 | 取下げ／スタッフ | 保留：申請の変更 |
| review | 1…3 | 勤務訂正の審査／審査担当 | 保留：審査業務 |
| actual | 1…3 | 実働の内訳／スタッフ | 合成練習。月の小計と承認待ちの本人提出値を区別 |
| leave | 1…3 | 休暇申請の期限／スタッフ | 合成練習。状態で一覧を絞り、休暇日と申請対応期限を区別 |
| closure | 1…3 | 月締めの状態／スタッフ | 合成練習。前月への移動と、過去の締め記録・現在の再締め待ちの区別 |
| holiday | 1…3 | 休日暦の読み方／スタッフ | 合成練習。架空の区分・絞り込みを識別。元日と変更先のペアを推定しない |
| plan | 1…3 | 確定した予定の変更／スタッフ | 合成練習。架空の予定の差分を比較し、実働と区別 |
| shift | 1…3 | 自分のシフト／スタッフ | 合成練習。リストからサンプルの予定・関連記録を閲覧 |
| record | 1…3 | 訪問記録の作成／スタッフ | 保留：記録送信 |
| draft | 1…3 | 下書き／スタッフ | 保留：内容保存と再開 |
| office | 1…3 | 内勤の登録／スタッフ | 保留：実績入力。`internal-work-month` は履歴閲覧だけで、代替受入にしない |
| past | 1…4 | 先月の提供記録／管理者 | 合成練習。期間指定、検索、詳細閲覧 |
| approve | 1…3 | 提供記録の一括承認／管理者 | 保留：保護された業務操作 |
| remand | 1…3 | 提供記録の一括差戻し／管理者 | 保留：保護された業務操作 |
| pdf | 1…4 | 帳票出力／管理者 | 保留：選択・出力範囲の判定。ファイル生成なし |

正式モックの合成練習は **7/18本・22/60手順**。保留 **11本・38手順**。実装場所：`past` と `shift` は `src/lib/manual/catalog.ts` と `src/components/manual/ManualGuidePortal.tsx`、`holiday`・`plan`・`actual`・`leave`・`closure` は `src/lib/manual/readOnlyDrills.ts` と `src/components/manual/ReadOnlyPractice.tsx`。7つとも業務画面に移動しない。モックの画面デザインは観察根拠であり、実機を操作した証跡ではない。

追加分は固定台本の53–72行を参照。既存表示の語句は `src/app/app/attendance-v2/me/` 配下の `SelfAttendancePageView.tsx`、`actuals/SelfVerifiedActualsView.tsx`、`OwnLeaveApplications.tsx`、`month-closure/OwnMonthClosureView.tsx` と照合した。月・日付・数値は架空。状態の読解に限定し、申請・承認・差戻し・締めなどの業務操作や実画面へのリンクは含めない。

## 固定モックとは別の補足記事：9本・21手順

| ID（手順数） | 参照先 | 対応 |
|---|---|---|
| shift-month (3)／shift-view (2) | 自分のシフト／旧章 shifts | 説明。月と表示形式 |
| history-day (3) | 自分の履歴／旧章 record | 説明＋架空の読解練習。リストとカレンダーで同日の件数を確認 |
| screen-navigation (2) | 共通レイアウト／旧章 common | 説明。メニューの出し方 |
| manual-index (2)／glossary-basics (3) | マニュアル／旧章 common・glossary | 説明。目次と用語 |
| notification-dot (2) | 通知／旧章 common | 説明＋架空の読解練習。点と件数・既読と業務完了を区別 |
| internal-work-month (2) | 内勤履歴／旧章 internal-work | 説明＋架空の読解練習。読み込み中・取得失敗・該当なしを区別 |
| overnight-notation (2) | シフトの予定の時刻／旧章 shifts | 説明＋架空の読解練習。「翌」を月末から翌月へ読み換える。計算や支払の意味は与えない |

合計16ガイド・43手順。うち操作できる練習は11ガイド・31手順（上記の固定7と補足4）、説明のみ5ガイド・12手順。[追加3教材の根拠](ordinary-help-sources.md)。履歴を含む補足4教材の選択肢は `src/lib/manual/readOnlyDrills.ts` に定義し、既存の公開IDと手順から取り出す。対象者・分類はすでに公開するガイドから作る検索条件で、権限を付与・推定しない。

## 元の19章と入口

全件 `/manual#article-<ID>`。章タイトル・対象者・旧本文の割当は `src/app/manual/page.tsx` の `manualItems` と `ManualContent` が正本。章IDが同じ `record` でも旧章の名前空間は固定ガイドとは異なる。以下の「なし」は新ガイドを足していない意味。既存資料、参照先、FAQや既存デモを削除したものではない。

| 旧ID | 旧章（既存の対象者） | 補足・固定練習との関係 |
|---|---|---|
| proposal | 提案書サマリー（全員） | なし。導入資料 |
| start | 利用開始・ログイン（全員） | なし。既存資料 |
| common | 共通画面と基本操作（全員） | screen-navigation, notification-dot, manual-index |
| permissions | 権限と見え方の設計（管理者） | なし。既存資料 |
| clients | 利用者管理と担当割当（管理者） | なし。既存資料 |
| form-settings | 初期セットアップと記録フォーム設計（管理者） | なし。既存資料 |
| record | 日々の記録作成（スタッフ） | history-day, shift は閲覧のみ。送信練習ではない |
| ai-import | AI一括取込とペーパーレス化（管理者） | なし。ガイドの検索・練習はAIを使わない |
| internal-work | 内勤記録と労務集計（スタッフ） | internal-work-month は履歴の見方のみ |
| shifts | シフト作成とカレンダー展開（管理者・スタッフ） | shift, shift-month, shift-view, overnight-notation。holiday, plan は別のV2教材で、旧章やV2実機を置き換えない |
| reports | 提供記録一覧と帳票出力（管理者） | past は閲覧のみ。帳票出力や承認は扱わない |
| statistics | 月末の予実確認（管理者） | なし。既存資料 |
| staff | スタッフ管理（管理者） | なし。既存資料 |
| accounts | アカウント・権限管理（オーナー） | なし。既存資料 |
| settings | Google連携と帳票セットアップ（オーナー） | なし。既存資料 |
| logs-backup | 監査ログ・バックアップ（管理者） | なし。既存資料 |
| security | セキュリティと監査対応（管理者） | なし。既存資料 |
| troubleshooting | 同期エラーと困ったとき（全員） | なし。既存資料 |
| glossary | 用語集（全員） | glossary-basics |

## 未検証・受入判定

上の表が埋まったことを、実際の業務経路・正式受入・本番反映とは数えない。#723の残りは、保留モックの対象可否・実画面との照合、PC・スマホ・拡大・実機での表示と操作、#725の配布契約および権限別の正式な提供範囲。ステージング／実記録／給与／GitHubの設定や公開範囲は変更していない。
