# 第5版の業務導線と画面比較

[親Issue #836](https://github.com/shougayaki-1/care-record/issues/836) の非本番統合結果です。[第5版の受入条件](../ui-ux-final-v5/implementation-plan.md) と [実装前監査](../ui-ux-final-v5/preimplementation-audit.md) に従い、画面操作と、認証・保存を伴う業務を別々に検証しました。

|比較対象|コミット|
|---|---|
|変更前、設計資料を統合した main|[daddc8e3](https://github.com/shougayaki-1/care-record/commit/daddc8e397dde2900fc66e4d0cc329ced2399b01)|
|U0〜U5とU6の共通入力欄の補修を含む製品候補|[`5cd8a175`](https://github.com/shougayaki-1/care-record/commit/5cd8a175712b5a933b5d951af87d683312978faa)|

## 代表操作

架空の事業所で管理者アカウントと本人の職員情報を紐付け、390／1440 CSS pxで各操作の対象と開始位置を揃えました。本人と勤怠管理は2027年1月7日、給与の内勤原本は同じ職員の1月5日です。本人画面は本人の読取、管理画面は管理者の読取を使います。条件未設定の職員は別人です。目標の画面を事前に開かず、開始点からのボタン・リンク・タブ・日付の実行を数え、業務領域をまたぐ場合だけ遷移に数えました。給与詳細の計測は、一覧から対象職員の確定版を開いた後からです。

|開始と到達点|390 px 操作／遷移|1440 px 操作／遷移|照合した内容|
|---|---:|---:|---|
|本人の月暦 → 1月7日|1／0|1／0|予定9〜17時、休憩1時間、実働7時間、内勤承認済み|
|本人の月暦 → 同日の内勤原本|2／1|2／1|本人指定（`own: true`）で同日の承認済み原本1件|
|本人の月暦 → 給与明細|1／0|1／0|空の応答で公開明細がない案内を表示。2,400円の表示なし|
|給与一覧 → 未設定者の条件入力|1／1|1／1|未設定の職員を指定し、一覧へ戻ると同じリンクに復帰|
|職員一覧 → 雇用契約・給与条件|2／0|2／0|該当職員の契約で時給1,200円。タブを開くまで給与条件の読取なし|
|締め済み給与詳細 → 1月5日の内勤原本|2／1|2／1|同じ職員の承認済み2時間。給与管理の元の確定版（第1版）へ復帰|
|勤怠管理 → 職員 → 1月7日|2／0|2／0|対象職員の当日根拠、本人の月暦と同じ実働・承認状態|
|**合計**|**11／3**|**11／3**|上限11操作・3遷移|

- 390 CSS px はタッチ、1440 CSS px は対象にフォーカスを置いてEnterで実行しました。移動のためのTabの回数はこの表に含めません。原本は該当日ごとに1件で、複数候補の選択や安全確認を含む場合の上限には使いません。
- 本人と勤怠管理では原本から同じ職員・日付のリンクに戻り、日別を閉じると該当日へ、管理の一覧へ戻ると該当職員へフォーカスが戻ることを確認しました。給与は職員・契約・期間・明細版・原本の日付を照合し、勤務の確認を経由した場合も一覧の元行へ復帰しました。
- 職員の勤務情報からシフトに進み、職員・月を保持して戻りました。給与条件は同一職員・同一月の別契約を先頭に置いた場合も、指定した契約の時給1,200円を表示しました。その契約が失効していた場合は選び直しを促し、別契約の金額や保存ボタンは表示しませんでした。いずれも元の給与行へ戻りました。明細版の変更、退職や権限失効などの条件は下記の自動試験でも検証しました。
- 閲覧専用の給与詳細で「一覧を再読」すると、取得中の旧額を隠し、同じ対象の同じ確定版で開いていた内訳・勤務原本と再読ボタンの焦点を保ちます。勤務の閲覧権限を失うと原本が消え、権限を戻しても原本を自動で取得しないことをChromiumの390／1440 CSS pxとWebKitの390 CSS pxで確認しました。

## 同じ条件での画面比較

Chromium で実際の製品コンポーネント、テーマと共通レイアウトを描画しました。比較する左右で同一の合成応答、役割、対象、入口と表示幅を使用し、初期表示または同じ対象を選んだ時点を記録しました。部品は同じ入力欄と表の組み合わせです。幅・高さの単位は CSS px です。

|業務|表示領域|変更前|変更後|着目点|
|---|---:|---|---|---|
|マイ勤怠|1440 × 1000|[変更前](screens/before-attendance-1440.png)|[変更後](screens/after-attendance-1440.png)|月暦と1月7日の予定・実働、原本と日別操作|
|マイ勤怠|390 × 844|[変更前](screens/before-attendance-390.png)|[変更後](screens/after-attendance-390.png)|同じ日を選択した直後の表示と日別の読み順|
|提供記録|1440 × 1000|[変更前](screens/before-records-1440.png)|[変更後](screens/after-records-1440.png)|1月の一覧。幅に応じて先頭の概要と一覧を並列表示|
|シフト|390 × 844|[変更前](screens/before-shifts-390.png)|[変更後](screens/after-shifts-390.png)|管理者の1月の月間予定。取消線と予定の詳細への入口|
|勤怠管理|1440 × 1000|[変更前](screens/before-work-1440.png)|[変更後](screens/after-work-1440.png)|同じ職員一覧で要確認日と内勤の承認待ちを比較|
|給与管理|1440 × 1000|[変更前](screens/before-payroll-1440.png)|[変更後](screens/after-payroll-1440.png)|同じ職員の確定・非公開の明細、内訳と管理者CSV|
|職員・アカウント|820 × 1180|[変更前](screens/before-staff-820.png)|[変更後](screens/after-staff-820.png)|同じ名簿から職員、アカウント、ロールへ|
|利用者|390 × 844|[変更前](screens/before-clients-390.png)|[変更後](screens/after-clients-390.png)|同じ利用者の一覧と検索、詳細への入口|
|事業所設定|1440 × 1000|[変更前](screens/before-settings-1440.png)|[変更後](screens/after-settings-1440.png)|基本情報の読み幅、設定項目と個別保存の入口|
|統計・予実管理|1440 × 1000|[変更前](screens/before-statistics-1440.png)|[変更後](screens/after-statistics-1440.png)|月内の同じ予定と記録から集計した参考値|
|共通部品|390 × 844|[変更前](screens/before-controls-390.png)|[変更後](screens/after-controls-390.png)|同じ操作、選択欄、通常状態と注意状態の見え方|

この画像と操作測定では認証済みの画面に合成の事業所・職員・読取結果と画面遷移のための検証用ルーターを渡しています。比較用データは画面ごとに独立しています。代表操作の1月7日は本人・勤怠管理とも承認済みで実働7時間です。勤怠管理の比較画像には、内勤の承認待ちがある別の合成例を使いました。給与画像は第1版が確定済みで、本人への公開前の例です。計算結果や保存・認可の正しさは画像から判定しません。実事業所の記録・給与・資格情報は使用していません。

## 統合した業務と回帰確認

ローカルの[共通テーマを含む候補](https://github.com/shougayaki-1/care-record/commit/91c840f2058cb65efa456e1860533d5c623e8041)で `npm run typecheck`、`npm run lint -- --max-warnings=0`、`npm run test:unit`、`npm run test:ui`、`npm run build` が成功しました。追加の給与再読修正後は、変更した給与経路の型・lintと関連単体試験、原本との往復、狭幅・文字拡大、再読と権限失効を確認し、統合した製品候補をビルドしました。影響のない画面の比較と計測はそのまま用いました。単体試験の既定条件で除外される個別の計測とMCP KPIの専用DB照合は含みません。CIは既存の自動選択に従い、各PRの検証範囲と初回の失敗・修正内容はPR本文に記録しました。CIの選択条件や業務上の期待値は変更していません。

U0〜U5の[統合先のコミット](https://github.com/shougayaki-1/care-record/commit/dc58f65206cf35ea943aa087e49f629d2957193c)と、[PC・モバイルの業務試験を実行した #847 の最終変更](https://github.com/shougayaki-1/care-record/commit/b6e455920320e66c616f4fa915dd44a8ccd0922a)は同一のファイル内容です。

[通常業務の既存E2E](../../tests/normal-product.spec.ts) は、ログインから提供記録・内勤、本人の申告と差戻し・再申請、15日締め、給与確定、本人公開、訂正と差額CSVを検証します。金額の期待値は従来と同じです。初回の7,200秒・2,400円、訂正後の2,700円、本人への再公開前は第1版だけが見え、再公開後には第2版と差額300円が見えること、差額CSVは900秒・300円で元の発行記録を参照することを確認しました。

[このCIの集計](https://github.com/shougayaki-1/care-record/actions/runs/53139797178/job/164561287087)では、PCの[一括確定・公開](../../tests/normal-payroll-batch.spec.ts)と[入職日の訂正・復元後の差額計算](../../tests/normal-payroll-reversion.spec.ts)が自動再試行で通過しました。モバイルではどちらも初回で成功しました。初回失敗の手順は成功時のCI集計に含まれず、原因は未特定です。1280 CSS pxの合成画面で前月の応答を遅らせ、締め月を変更し、再読・職員と期間の選択・詳細・勤怠への移動・元の給与一覧への復帰を確認しました。

PC・モバイルの全体E2Eジョブでは、[添付画像の専用保存・再表示と監査](../../tests/report-image-machine.spec.ts) は既存設定で対象外です。専用アカウントを用意した隔離DBが必要なため、この操作は未確認です。

|担当業務|PR|検証した変更とCI|統合コミット|
|---|---|---|---|
|U0 共通基盤|[#844](https://github.com/shougayaki-1/care-record/pull/844)|[66dea5d0 通過](https://github.com/shougayaki-1/care-record/actions/runs/53127660781)|[`93417df8`](https://github.com/shougayaki-1/care-record/commit/93417df84c448d7524c7d2cd5c56c2aafb00efc8)|
|U1 マイ勤怠・シフト|[#845](https://github.com/shougayaki-1/care-record/pull/845)|[b3d43f07 通過](https://github.com/shougayaki-1/care-record/actions/runs/53130697927)|[`f80904a8`](https://github.com/shougayaki-1/care-record/commit/f80904a852afed5d70cb75b374dea7b204ce8813)|
|U1 シフトのStory補修|[#865](https://github.com/shougayaki-1/care-record/pull/865)|[6f6e2ecd 通過](https://github.com/shougayaki-1/care-record/actions/runs/53133107167)|[`682aa3b2`](https://github.com/shougayaki-1/care-record/commit/682aa3b21fb3692dd65384882654de7b100e1c40)|
|U2 勤怠・記録と原本|[#849](https://github.com/shougayaki-1/care-record/pull/849)|[92735088 通過](https://github.com/shougayaki-1/care-record/actions/runs/53132718430)|[`271d416c`](https://github.com/shougayaki-1/care-record/commit/271d416c6795cda8586dab525140460bd1bca454)|
|U2 入力の拡大表示|[#867](https://github.com/shougayaki-1/care-record/pull/867)|[03a8575a 通過](https://github.com/shougayaki-1/care-record/actions/runs/53135612402)|[`74614597`](https://github.com/shougayaki-1/care-record/commit/7461459710aceb4144501cb9a468d64911bad388)|
|U3 給与・統計|[#847](https://github.com/shougayaki-1/care-record/pull/847)|[b6e45592 通過](https://github.com/shougayaki-1/care-record/actions/runs/53139797178)|[`dc58f652`](https://github.com/shougayaki-1/care-record/commit/dc58f65206cf35ea943aa087e49f629d2957193c)|
|U4 職員・利用者・設定|[#848](https://github.com/shougayaki-1/care-record/pull/848)|[cf8aea19 通過](https://github.com/shougayaki-1/care-record/actions/runs/53135824402)|[`90ec4d87`](https://github.com/shougayaki-1/care-record/commit/90ec4d875065f804dac9a0739efc389e58633bd7)|
|U5 横断導線|[#846](https://github.com/shougayaki-1/care-record/pull/846)|[94e3c231 通過](https://github.com/shougayaki-1/care-record/actions/runs/53129564335)|[`b2dc151d`](https://github.com/shougayaki-1/care-record/commit/b2dc151df5087d17a48fab4256286f99c75a7abf)|

U6自身の最終CI・レビュー・統合結果は [親Issueの進捗](https://github.com/shougayaki-1/care-record/issues/836#issuecomment-8278304416) に集約します。

|確認箇所|残した境界と確認方法|主な試験|
|---|---|---|
|提供記録・内勤・勤務|一覧の概要選択と一括対象を分離。内勤は事業所・職員・期間・正式な原本IDを既存の認可済み読取で照合。原本を開けない担当者にはリンクを出さず、勤務として認可された状態は表示。原本の承認・差戻しと勤務日・月締めの状態を分けて確認。|[日別・原本](../../src/app/app/attendance-v2/work/WorkExplorer.test.tsx)、[本人の原本](../../src/app/actions/internalWorkHistory.test.ts)|
|承認待ちの絞り込み|別の保留理由が優先され、要約だけでは個々の原本の承認状態を特定できない場合は「承認待ち・原本確認」に残します。確かめられた日だけを待ち日数に数え、内勤原本の件数とは分けます。職員を選択して日別で確認できます。|[職員と保留理由](../../src/app/app/attendance-v2/work/WorkExplorer.test.tsx)|
|給与・明細・CSV|職員・契約・期間と明細版を照合。不一致時に別契約を選ばず、更新後に古い一括対象を破棄。閲覧専用の再読、管理者の未保存入力、遅延応答、未設定・0円・未計算を個別に試験。確定CSVを取得する管理者と明細を閲覧する本人を分けて確認。|[給与台帳](../../src/app/app/attendance-v2/payroll/PayrollRegisterPage.test.tsx)、[給与条件](../../src/app/app/attendance-v2/settings/payroll/PayrollSettingsPage.test.tsx)|
|職員・アカウント・ロール・利用者|名簿のみ、招待中、退職、再加入、担当外、別事業所を区別。再加入時のメンバーシップ、給与条件の版と締日を照合。失効した対象や保存応答不明の処理をそのまま再送しないことを試験。|[職員と契約](../../src/app/app/staff/page.test.tsx)、[アカウント](../../src/app/actions/accountActionResults.test.ts)、[再加入](../../src/app/app/accounts/page.test.tsx)|
|横断導線・設定・統計|権限別の入口、本人シフト、旧URL、戻る・進む、検索条件・位置・選択の復帰を確認。元データを再取得し、表示位置を戻すための機密本文や一括対象を永続保存しない。統計の参考値と給与の確定額を分離。|[原本の復帰](../../src/hooks/recordForm/useRecordReadbackReturn.test.tsx)、[限定集計](../../tests/attendance-group-total.spec.ts)、[統計](../../src/components/statistics/StaffReportView.test.tsx)|

## 表示・アクセシビリティ・性能

- 390／820／1440／3840 CSS px で本人の日別、管理の1920 CSS pxでは職員の切替と日別の原本・内訳の配置を確認。設定は広い画面でも入力欄の幅を制限しました。320 CSS px・文字200%で勤務と給与条件の空欄・入力後・長い項目名・単位・必須印をChromiumとWebKitで確認。専用のカレンダーやタブは領域内で移動でき、ページ全体の横はみ出しはありませんでした。
- 320 CSS pxのタッチ設定で共通部品、提供一覧と概要、本人日別、管理の職員選択、給与の勤務原本、職員の契約条件、シフトの対象領域を確認。入力欄やスイッチはラベル等を含む有効範囲で測り、標準操作に44 × 44 CSS px未満のものはありませんでした。密な月暦には一覧・日別の経路もあります。これらの状態でaxeの対象ルールに違反は検出されませんでした。WCAG全体への適合判定は行っていません。
- PlaywrightのiPhone 13（WebKit、390 CSS px）とPixel 5（Chromium、393 CSS px）で、提供記録の「表示対象」と「利用者」を操作しました。ネイティブselectとMUIの選択欄はどちらも通常44 CSS px、文字200%で63 CSS pxの高さでした。利用者名の反映と「AIのみ・要確認」の遷移先を照合しました。
- 入力欄の3pxのフォーカス枠が入力中の項目名を横切る事象をStoryで再現し、フォーカス中のラベル背景を共通テーマの白に揃えました。修正後に枠と背景を照合し、既存のStorybookテストを通過。日別・原本・給与・職員でキーボードによる実行と元の対象への復帰を確認しました。給与管理の確定版の詳細では元の勤務日に復帰した直後のTabで原本リンクに移動でき、別に確認した勤怠管理では日別の内訳をEscで閉じて元の日付に復帰できました。
- ChromiumとWebKitでローカルビルドの実App Routerのログイン初回、招待用の入口からログインへの同一文書内遷移と再読込を確認。変更前にブロックされたインラインスタイルをテーマに移し、CSPは維持。nonce付きのSSRスタイル、ライトテーマのCSS変数と `#2255CC`、ズームを許可するviewportが一致。 認証前のログイン、パスワード再設定、招待入口でCSP違反・hydrationエラーは検出されませんでした。WebKitがループバックをHTTPSに変換した場合は試験側で同じローカルHTTPサーバーに接続し、製品コードやCSPは変更していません。

- 操作数の計測とは別に、表示中のブラウザの幅を変更し、合成の読取回数を確認しました。本人の月内の日付選択・閉じる・再表示で勤務読取は初回のみ。管理の職員一覧で1回、対象職員の選択で1回、同じ職員の日別切替・幅変更による追加はありません。給与は「勤務原本を確認」を展開するまで勤務を取得せず、展開後の幅変更も同じ応答を使用しました。事業所・権限変更や保存後の再読は維持しています。PCの業務メニューは勤怠の認可情報を共有して読み取ります。
- 整合性を守るため、週だけを表示中は全体マトリックスPDFを無効にし、月間・リストでの出力を案内します。Chromiumで1月31日から2月6日の週の予定と取消線を含むPDFを出力し、月間・リストからの2月の全体表は抽出テキストと描画が一致しました。既存の全体表にはスタッフ名列で見出しと本文に5ptの罫線のずれがあります。日付と時刻は読み取れ、既存帳票の罫線は変更していません。

### 計測の条件

|実測した箇所|変更前|変更後|
|---|---:|---:|
|本人の月暦で1月7日を選択、390 CSS px|36 ms|23 ms|
|同じ操作、820 CSS px|39 ms|27 ms|
|同じ操作、1440 CSS px|39 ms|42 ms|
|同じ操作、3840 CSS px|29 ms|32 ms|

合成の読取済みデータを使い、Chromiumでキー操作がクリックを発生させた時点から、日別の見出しがDOMに現れた次の描画フレームまでを各1回測りました。処理時間の分布や実通信、性能目標の達成を示す値ではありません。

同じビルド条件でルートごとの初期JavaScriptを比較すると、提供記録 417→423 KiB、マイ勤怠 408→438 KiB、給与 410→424 KiB、職員 407→445 KiB でした。共通部品・レイアウト・ページに対応するwebpack出力を重複排除し、gzipレベル6で圧縮した推計です。遅延読込やキャッシュを含む実転送量は未測定です。比較した中で増分が最も大きいのは職員の38 KiBです。

## 維持する経路と未確認範囲

- [UI基準](../ui-system.md) と [例外](../ui-exceptions.md) に沿い、MUI 7.3.11 のライトテーマ・CSS変数、共通UI、業務画面の配置に分けて統合しました。ボタンの角丸は4px、PCのボタン・入力・単行表の基準は36・40・40px。通常の状態名は文字で表示し、主操作・選択・フォーカスに `#2255CC` を使用します。既存のDataTableと専用表を維持します。
- [既存のURLと復帰先](../attendance-and-payroll.md)、認証・外部連携の戻り口、印刷帳票、操作できるフィルター、シフトの識別色、グラフの凡例は用途があるため維持しました。限定公開集計は通常メニューから外し、限定経路・API・CSV・MCPを保持しました。本人のシフトにはシフトの認可を使います。
- タッチとモバイルはブラウザによる再現です。物理端末での操作・ピンチや支援技術の実機検証、同時刻の多数の予定、実メール・Google連携・限定受取人の実運用、外部サービスへの送信、実負荷での応答時間と長期の性能は未確認です。承認済みの範囲で自動選択されたCIを使用し、手動の業務E2E、旧版切替試験、全台帳の再検証は追加していません。
- mainへのマージ、本番配備、業務DBへの変更、正式な給与の確定・公開、外部送信は実施していません。オンライン専用の契約を維持しています。
