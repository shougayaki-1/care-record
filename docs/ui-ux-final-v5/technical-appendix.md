# CareRecord 第5版｜技術追補・根拠資料

> **後続の外観決定（2027-01-01）:** 本資料の業務導線・実装責務は継承するが、色・角丸・密度等の視覚仕様は採用済みのカプセル型 Material デザインへ置換した。現行の正本は [UI system](../ui-system.md) と `src/theme.ts`。旧モックの見た目を再移植しない。

**実装前独立監査の確定補足**：[変更境界・最小検証](preimplementation-audit.md)。最終モックの見た目と確定業務仕様は変更しない。

# 第5版に組み込む技術仕様｜MUIテーマ・業務画面の密度

**決定：既存のMUI 7テーマをそのまま正本にし、U0でライトテーマのCSS変数出力を有効にする。** 目的はMUI部品・ネイティブ入力・非MUI作業面の色と状態を一か所から供給すること。MUIのメジャー更新、MD3の完全再現、新テーマパッケージ、ダークモード、密度切替設定は不要。高密度化は情報の余白と重複表現から行い、本文とタッチ目標は削らない。

**既存計画への差分**：U0＝トークン・テーマ・共通部品、既存のズーム制限の解除。U1〜U5＝変更対象だけを共通の表現に揃え、ペイン数・選択状態・認可を維持。U6＝既存Storyと代表業務で一度、SSR初回／遷移・拡大・タッチ・キー操作を確認。追加サイクル・全画面書換え・新CIは設けない。既存のSSR/nonce確認は実App Routerで代表一回、WebKitは該当入力部品のスポットで確認。幅で独立した読取ツリーを重複マウントせず、既読期間の日付切替に追加読取を発生させない。この資料の数値は次工程の設計値。今回製品の実画面で新テーマを適用・計測したものではない。

## 基準コードと発見

対象 [care-record 0b7684e9](https://github.com/shougayaki-1/care-record/tree/0b7684e9e824676cfdc32eeba939fc25b69aa7de)。[package.json](https://github.com/shougayaki-1/care-record/blob/0b7684e9/package.json) は material/icons ^7.3.7、material-nextjs ^7.3.6。[lockfile](https://github.com/shougayaki-1/care-record/blob/0b7684e9/package-lock.json) の解決値は **@mui/material、@mui/icons-material 7.3.11、@mui/material-nextjs 7.3.10、@emotion/react 11.14.0、@emotion/styled 11.14.1、Next 16.5.3、React 19.2.3**。X Data Gridなし。最新版の公式資料と、固定版7.3.11の公式資料・既設パッケージを区別した。

- [src/theme.ts](https://github.com/shougayaki-1/care-record/blob/0b7684e9/src/theme.ts)：既にdesignTokens、createTheme、TypeBackground拡張、ライト固定、Button/Input/Card/Dialog/TableCell等の共通調整がある。現状ブランド #1A73E8、入力とボタン8px、ダイアログ28px、見出し700、表見出しは着色。cssVariables未指定。これを更新し、別デザインシステムを重ねない。
- [src/app/layout.tsx](https://github.com/shougayaki-1/care-record/blob/0b7684e9/src/app/layout.tsx)：既にAppRouterCacheProvider（v15-appRouter、nonce付き）→ThemeProvider→CssBaseline。**viewportにmaximumScale:1・minimumScale:1・userScalable:false**。幅とinitialScaleを残し、拡大・ピンチを制限する指定を外す。旧themeColorの値も共通ブランドに合わせる。これはV5の拡大要件を妨げる現行設定の是正で、機能追加ではない。
- [globals.css](https://github.com/shougayaki-1/care-record/blob/0b7684e9/src/app/globals.css) の旧 --primary-blue、body本文色とテーマが並立。srcの旧変数は定義のみで参照なし。参照先を再チェック後、死んだ定義は除く。bodyの色はCssBaselineへ。既存Tailwind／スクロール機構は一括改修しないが、既存body overflow:hidden下で拡大時の各ペイン到達を確認する。
- [AppButton](https://github.com/shougayaki-1/care-record/blob/0b7684e9/src/components/ui/AppButton.tsx) はcontained既定、intent・disabled/処理中制御あり。色と行動を混同せず主/副/補助を明示、処理中と無効はそのまま。[Fields](https://github.com/shougayaki-1/care-record/blob/0b7684e9/src/components/ui/Fields.tsx)には fullWidth の共通入力とMUI MenuItem版selectもある。既存のMUI選択と実native selectを同一物として書き換えない。項目データと入力の幅はレイアウトが決定。[Layout](https://github.com/shougayaki-1/care-record/blob/0b7684e9/src/components/ui/Layout.tsx)のSectionCardは既に区画型、色付きStatusChipは読むだけの用途から除去。操作可能なフィルター／解除等の挙動は別。
- [.storybook/preview.tsx](https://github.com/shougayaki-1/care-record/blob/0b7684e9/.storybook/preview.tsx)も同一theme＋CssBaseline＋globalsを読み込む。Story用独自テーマは作らない。

## 三層の責務とCSS変数

1. **トークン・テーマ**：既存designTokensに意味名を付ける。例：brand.main（#2255CC）/brand.hover（#1B44A3）/surface.selected（#E8EEFC）/border.input（#80868B）。palette.primary.main/dark、action.selected、background.default/paper、text.primary/secondary、divider、error.main、warning.main等とV5パレットを接続。選択背景の自動透過と区別し必要な部品の選択stateで明示。輝度だけで状態を伝えない。シフト本人色・グラフ識別色とは独立。非MUIのCSSは出力された --mui-palette-* を参照、ブランド名の旧CSS変数との二重保守は禁止。MUIの既定マッピングにない角丸・部品密度のみ --cr-radius-*／--cr-control-* 等を必要な箇所に生成し、値は同じトークン由来とする。JSのspacingは既存8px単位（0.5＝4px）。CSSで数値トークンを使う場合は長さの単位を明示する。
2. **共通UI**：defaultPropsは既定動作・採る見た目（disableElevation、small／outlinedなど）に限定。styleOverridesはroot・input・paper等各slotの共通形／最小高さ・focus-visible等に使う。props条件による繰り返しは該当slot内のvariants（例：MuiButton.styleOverrides.root.variantsでcontained+primaryとoutlined+secondary）。状態のifを各業務画面に複製しない。通常の状態語は文字コンポーネントへ、エラー／重大な警告にだけ意味色。テーマでは権限・対象・disabledの業務判断・ラベル読み上げ・データ処理は決めない。
3. **レイアウト**：PageLayout／PageBody／PageSectionと業務ページが一覧・詳細・原本の並び、内容ごとの最大幅・折返しを持つ。カレンダー、テーブル、フォームを一律に横へ延ばさない。ページ内sxは配置・固有レイアウトだけ、色・状態・サイズ体系を増設しない。

**設定**：既存createThemeにcssVariables:trueと既存palette.mode:'light'を使い、既存themeを唯一のThemeProviderへ渡す。標準の --mui- プレフィックスのまま。theme.varsは生成・参照用で、引数に独自varsを書かない。TSで使用時は全体に一度だけ import type {} from '@mui/material/themeCssVarsAugmentation'。既設7.3.11でcreateThemeをメモリ上で呼び、primary.mainが「var(--mui-palette-primary-main, #2255CC)」、colorSchemesがlightのみになることを確認した。独自の暗色切替、InitColorSchemeScript、別のCssVarsProviderは導入しない。テーマが'use client'であることに注意し、サーバーのviewportメタデータにもブランド値が必要なら、静的値だけを両境界から読める既存用途のトークンモジュールへ分離する（テーマ自体をサーバーから実行しない）。[静的PWA manifest](https://github.com/shougayaki-1/care-record/blob/0b7684e9/public/manifest.json)のtheme_colorは既に#2255CCなので変更不要。静的JSONに実行時テーマを読み込ませる基盤は作らず、既存の確認で静的トークンと一致を照合する。

**SSR**：現行のEmotion cache providerとnonce、ThemeProviderの順を保つ。v9の例に合わせてNext16用のimportやCSSレイヤーを機械的に変更しない。TailwindとCSSの宣言順は差分確認。U0受入では難しい全ページに広げず、テーマ非依存の素のinputとMUI入力を含む代表1画面に直接アクセス→内部遷移→再読み込みし、サーバー初回のhead内スタイル・nonce、テーマ色・フォーカス、コンソールhydrationエラー、既存Story同条件を確認。suppressHydrationWarningを追加して隠さない。

## 密度契約（寸法はCSS px、文字のみrem、下限値。多行や拡大時は高くなる）

|要素|PC・精密ポインタ|タッチ／両対応端末|
|---|---|---|
|主副ボタン／独立アイコン|最小高36、アイコン領域36×36|最小44×44。絵柄は18–20、領域だけ拡大可|
|単一行フォーム／選択|最小高40、本文16|最小高44、本文16。横幅は日付・名称等の内容に合わせる|
|表ヘッダー／1行データ|基準36／40。表内の独立ボタン36を確保|非操作ヘッダー36、ソート等の操作があれば44。操作行は最小48、子操作は44×44|
|2行のデータ|基準56、複数行内容で自然伸長|基準64、全文・明細を読めること。縮小して詰め込まない|
|文字・強調|本文1rem、補助・表見出し0.875rem、節1.125rem、ページ1.625rem|同じ。行間1.4〜1.5、入力・本文は1rem。カレンダー短縮ラベルのみ0.75rem下限、同内容を日別詳細の1remで提供|
|区画・行の間隔|横12〜16、セル縦4〜8、関連フィールド間12、節間24、作業面外周16〜24|横12〜16、セル縦8、フィールド間12〜16、節間24、外周12〜16。必要な高さは先に確保|

- 画面幅だけでタッチか否かを決めない。基本は44、精密ポインタ＋hover環境は36/40を許す。any-pointer:coarseの場合は後置の上書きでタッチを優先。大きなiPad／タッチ付きPCでも小さくならない。画面幅はペインと優先列の切替に使う。
- 44は独立操作の目標。日付の7列格子が細幅で44幅を保てない時は、余白を絞り、隣セルとヒット領域を重ねず、1セル1日、当該日を開く44高以上の一覧ビューも用意。セル内に複数の小ボタンを置かない。通常のリンクテキストや非操作の状態文へ一律に44高を課さない。内側の子ボタンと親行の二重発火を防ぐ。
- ブラウザ既定のフォントサイズ変更・200%拡大を妨げない。height固定やnowrapで内容を切らない。長い日本語操作は2行やツールバーの折返し。モバイルとデスクトップで計算対象・集計値・選択を変えず、低優先列は詳細で読めるようにする。色だけで選択しない。3px focus-visible、実際のdisabled・処理中、強制色のネイティブフォーカスを維持。
- native selectはV5で確認したWebKitの縮みを踏まえ、見かけではなく実際に触るレイアウトボックス44を確認。Tab・Enter・Space・Esc・戻りフォーカス、実際のiOSピンチとタップは、実装時に確認した範囲に限り報告する。WebKitエミュレーションをiPhone実機合格と扱わない。

## 実装規約に足す一文
既存MUI 7のテーマ→共通部品→画面の順。CSSは生成済み意味変数を読む。高密度はラベル・余白・表示列から調整し、独立タッチ領域、文字拡大、業務情報は削らない。共通部品だけを変えた変更に新テーマ・新依存・独自バッジ・密度切替・全件のスクリーンショットCIを添えない。

## 確認に使ったMUI公式資料（2027-01-01）
- 現行公開版表示 **Material UI v9.6.0**：[CSS variables](https://mui.com/material-ui/customization/css-theme-variables/usage/)／[テーマ部品](https://mui.com/material-ui/customization/theme-components/)／[Next.js](https://mui.com/material-ui/integrations/nextjs/)／[密度](https://mui.com/material-ui/customization/density/)。最新版の推奨構造を参照したが、導入バージョンの更新は決定していない。
- 製品と同じ **7.3.11**：[CSS variablesとTypeScript](https://v7.mui.com/material-ui/customization/css-theme-variables/usage/)／[defaultProps・slot styleOverrides・variants](https://v7.mui.com/material-ui/customization/theme-components/)／[App Router配信](https://v7.mui.com/material-ui/integrations/nextjs/)／[密度は部品単位で調整](https://v7.mui.com/material-ui/customization/density/)。数値はMUI規定ではなくCareRecordの業務上の採用値。


---

# 一覧は何で作るか｜第5版仕様・実装判断（確定）

**今回はMUI Xを追加しない。** 一覧には、素の表（MUI Table）または既存の共通DataTableを使う。日付を選ぶ業務はカレンダー、原本確認は一覧＋詳細ペインを維持する。4Kの余白は新ライブラリではなく、一覧幅・列の優先順位・詳細ペインで生かす。最初に改善するのは、行アクションをキーボード・タッチで同じように使えることと、何件を選んで何が対象になるのかを変えないこと。

## 根拠と境界
- [調査固定版](https://github.com/shougayaki-1/care-record/tree/0b7684e9e824676cfdc32eeba939fc25b69aa7de)。第4版の54入口台帳を再利用。以下は実際に一覧を描画する機能単位。一覧のないフォーム、認証画面、リダイレクト、同じ編集用画面まで別々のGrid候補には数えていない。
- ここでの件数はコードの取得上限・ページサイズ・表示単位。本番の職員数や請求・給与記録数ではない。DB、本番、利用者個別の記録にはアクセスしていない。「取得分」と書いた箇所はUIに独自ページングがない意味で、全DB件数、一度で全量取得できる保証、無制限という意味ではない。
- [lock](https://github.com/shougayaki-1/care-record/blob/0b7684e9e824676cfdc32eeba939fc25b69aa7de/package-lock.json)：MaterialおよびSystem 7.3.11、React 19.2.3、Next 16.5.3、x-data-grid導入なし。確認したMUI X公式文書はv9.20.0。v9のMaterial/System peerは ^7.3.0 または ^9.0.0 で、React 19も対象。現行に対し互換範囲上の大規模更新は不要だが、実際に依存解決・ビルドしたという意味ではない。無関係な更新はしない。[公式移行表](https://mui.com/x/migration/migration-data-grid-v8/)・[導入条件](https://mui.com/x/react-data-grid/quickstart/)
- 現DataTableはMUI Tableの薄い表現部品。列・キー・空/読込・横スクロール・小幅時の別レンダラを提供するが、DB検索、順序、ページ、選択、認可は持たない。比較対象はこの部品だけでなく既存の業務別Tableにも及ぶ。「DataTable維持」は全画面の書き換え指示ではない。

## 画面ごとの採否
|業務（現行の表示単位）|検索・順序・詳細・選択の実態|第5版で使うもの／理由|
|---|---|---|
|提供記録一覧・帳票（50行／サーバページ、正確な総件数）|事業所・日付・利用者・状態・シフトでサーバ絞込。開始日時または利用者名＋IDで安定ソート。同条件の次ページで選択IDを維持し、条件変更でリセット。原本に移動し戻る。更新は最大100件、出力1,000件で表示件数とは別。|専用RecordListTableを維持。任意セル編集はさせない。コンテキスト別の権限、選択、戻り位置を標準の「全て選択」に置換しない。移行コスト高。|
|勤怠管理（サーバで職員12名／ページ×期間の日付列）|SQLが権限・対象事業所→氏名／担当範囲→順序（表示順・氏名・ID）→ページの順に適用。注意対象スイッチは読み込んだページ内。職員・日から詳細、原本へ。確認／承認の選択は当日の権限・対象を見て別管理。|DataTable＋カレンダー＋詳細。PCで固定した職員列と日別詳細、スマホは注目日の値に絞る。表を拡張するためだけのPro列固定は不要。未確認のマークを全事業所検索のように見せない。移行高。|
|マイ勤怠・シフト|本人の日/月と予定・実績が選択の単位。シフト管理はFullCalendar、表示範囲でシフトを読む。シフトパターン表も1行＝1設定。|既存カレンダー／簡易表。月・日・ビュー・復帰状態を引き継ぐ。長大な横表をスマホの既定にしない。|
|給与管理（許可された月の職員×給与期間をRPC取得し、端末で12行／ページ）|月→職員／給与期間フィルタ。権限付きの行だけが選択可能で、可視行から確定等の対象を組む。勤務実績・原本・明細へ移動。氏名や単一職員IDだけが行のIDではない。|DataTable。職員の再選択や給与計算の二重実装を招かない。同一対象・月・ページ・正式な対象確認を保持する。仮想化しても給与計算・転送量は減らない。移行高。|
|本人の給与明細／旧職員窓口|本人に許可された明細を対象月等から確認。組織内の職員横断リストではない。|既存の本人用一覧＋詳細のまま。管理者用Gridの列を隠して流用しない。|
|職員名簿／アカウント／ロール|名簿は事業所の取得職員を現役／退職に分け、保存した表示順で並べ替え。アカウントは取得分を本人→オーナー→有効順等で表示、行ごとの招待・ロール編集等。従来ページには各行をサーバページングする処理はない。権限表は機能×権限のマトリクス。|検索できる一覧＋職員／アカウント／ロールそれぞれの同じ詳細編集先。並び替え操作はデータの順序変更で、列ソートとは区別。小画面は一覧→詳細。権限表は意味のある表見出しとチェックの関連を維持。移行高。|
|利用者管理（取得後20行／ローカルページ）|事業所とアーカイブ条件で取得、作成日降順。氏名は端末でNFKC正規化して部分一致。キーと復帰元indexで元のページへ戻る。行の詳細・設定・編集のボタンがある。|DataTable。第5版の検索と復帰を維持。データ取得が遅い場合はクエリの絞り方を先に見直す。移行中。|
|統計・予実管理（対象月・職員/利用者の集約行、またはシフト差異行）|対象月・表示目的に応じ集計。差異と明細を展開・原本やシフトへ。通常のページ番号を持たず、集計後の該当行が対象。列数は割増定義等で変わる。|集計用の表＋詳細。PCは数値を右揃え、モバイルは主要値を先に表示。Gridの標準集計で計算し直さない。単一の巨大なスクロール領域にしない。移行高。|
|監査ログ（UI既定で最新100件、actionは1〜200件／offset、CSV上限10,000件）|サーバで事業所・権限・期間を絞り日時順、表示済みの行を日時／操作者等の単一列で再ソート。現UIからはoffset指定なし。選択一括更新なし。CSVは別認可済み処理。|今回はTableを維持。「最新100件の並べ替え」と全期間の順序は別。将来、多数の行・列を頻繁に探索し、以下の条件を満たしたときだけ、最初の読取専用比較候補にする。列が少なく100件のままなら比較自体不要。移行中。|
|バックアップ閲覧（日・ファイルの取得分）|対象スナップショット内で利用者・担当等を絞る。1件の詳細を開き戻る。ページ番号なし。|DataTable。行クリック呼び出しはこの画面のみで、PCにもスマホにも既に明示「詳細」ボタンあり。行を余分なTab停止点にせず、このボタンにフォーカスを戻す。大量時も、先に既存絞り込み／ページ分割を検討。|
|削除申請・AI送信・訂正案|削除申請は未処理フィルターをサーバ取得上限200件より前に適用。個別IDの結果と最新一覧を区別。AI候補は新着順100件で上限到達を明示。保存済み訂正案は20件単位の前後移動から個別レビューへ。|既存の簡易表・キューを維持。「上限到達」「未処理」「0件」を区別し、Grid全体選択を付けない。|
|内勤記録／自分の履歴|内勤は月・閲覧範囲・必要に応じた職員指定で取得、開始日時降順・ID順。履歴は日別またはJST月の結果と原本への遷移。|業務リスト＋カレンダーを維持。サーバ認可に基づく選択肢、訂正履歴を残す。|
|事業所設定、ロール別権限、役職等のプリセット、シフトパターン|設定定義を対象にした編集、直接保存、対象日、版が主。監査ログのような多行探索とは目的が違う。|フォーム＋見出し、定義列がある部分だけTable。単票・設定・権限編集にGridを導入しない。|

**追跡用コード**（上記固定版からの相対パス）：`src/utils/reportListData.ts`、`src/app/app/reports/ReportsClientPage.tsx`、`src/components/record/RecordListTable.tsx`、`src/app/app/attendance-v2/work/{WorkExplorer,PeriodOverview}.tsx`、`src/app/actions/attendanceWork.ts`、`supabase/migrations/20270101011623_normal_attendance_sources.sql`のread_attendance_work、`src/app/app/attendance-v2/payroll/PayrollRegisterPage.tsx`、`src/app/actions/normalPayroll.ts`、`src/app/app/{clients,staff,accounts,logs,backup,statistics}/page.tsx`、`src/app/actions/organization.ts`のgetAuditLogs、`src/components/statistics/{ShiftVarianceView,StaffReportView}.tsx`、`src/app/actions/internalWork.ts`、`src/components/ui/DataTable.tsx`。

## Community版でできること／契約されないこと
|比較軸|既存Table/DataTable|MUI X Community（MIT）|
|---|---|---|
|表示・取得|渡した行を描画。上限・件数・ページは画面／読取処理が決める。|ページング有効（無効化不可）。最大100行**／ページ**で、全データ100件という意味ではない。serverモード、前後移動、既知/未知の件数を扱える。全件に対するソート／条件は、許可された行集合でサーバがページ分割より前に適用する。[公式Pagination](https://mui.com/x/react-data-grid/pagination/)|
|列・絞り込み|既存の業務フィルター、列見出し、選択は画面に適合。|組込は単一ソート基準・単一filter条件＋quick filter。複数列の同時ソート／複数filterはPro以上。既存の「期間＋職員＋状態」等は業務用の外部フォーム＋サーバ条件として維持できる。列の固定やグリッド内の展開パネルはPro、行グループ集計等はPremium側。これらを利用前提としない。[Sorting](https://mui.com/x/react-data-grid/sorting/)・[Filtering](https://mui.com/x/react-data-grid/filtering/)・[プラン比較](https://mui.com/x/react-data-grid/features/)|
|性能|全表示行をDOM化するが、12/20/50行などに限定済み。既存依存を共有。|行・列仮想化で画面付近だけ描画。Communityの行仮想化は100行までで、これはページ数や検索可能件数の制限ではない。autoHeightでは行仮想化は効かないため、高さの制約とズーム・内側スクロールに注意。列定義・slotsなどの参照は安定させる。DB処理時間や転送量を自動では削減しない。追加JS・初期化・セルレンダラーのコストあり。[Virtualization](https://mui.com/x/react-data-grid/virtualization/)・[Performance](https://mui.com/x/react-data-grid/performance/)|
|モバイル・大画面|既にmobileCardRenderで同じデータから小幅リストを描ける（外観をカード化する必要なし）。PCは重要列＋詳細ペイン。|ProのlistView/listViewColumnをCommunityの機能とは扱わない。v9.20の[Community API](https://mui.com/x/api/data-grid/data-grid/)にはlistViewColumnがなく[Pro API](https://mui.com/x/api/data-grid/data-grid-pro/)にはある。[公式モバイル例](https://mui.com/x/react-data-grid/list-view/)もPro。無料で採るなら、小幅リストは同じ状態・読取を共有する別表示。|
|選択・アクセシビリティ|native tableの見出しと行関連、通常リンク／ボタンのTab操作が自然。行にonClickを付けるだけではキーボードで起動できない。|矢印キーでセル移動する複合ウィジェット。チェックボックスで複数選択可能。ただし選択範囲／全選択の意味は業務契約に従い、ページ切替で消えるID、変更済み／不可視IDを自動承認しない。カスタムセル内のリンク／ボタンはparams.tabIndexに従い、Tabがすべてのセルに止まらないようにする。どちらもスコープ再検証はサーバ側。[行選択](https://mui.com/x/react-data-grid/row-selection/)・[Accessibility](https://mui.com/x/react-data-grid/accessibility/)|

## 実装指示と将来の判断基準
1. **今のCodex実装**：新規パッケージを追加せず、既存の表・行・モバイルリストをテーマ密度トークンに揃える。見出し、並べ替え方向（aria-sort）、空・読込・失敗を明確にする。行の選択と詳細ナビゲーションは別にし、主要アクションをリンク／ボタンで表現。現DataTableのTab可能な行単体には起動キー処理がなく、モバイルlistitemのみのクリックも主要導線にしない。既に独立した「詳細」がある場合は不要な行tabIndexを外す。表を広げるかペインを出すかは実効幅、タッチはポインタ種別でも判定。権限で返さない項目を隠し列・ダウンロード・状態保存に含めない。
2. **再比較の発動条件**：利用者に「大量の表を縦横に探索する」具体的業務があり、対象画面の実際の件数分布または本番を読まない再現データで、ページ内の行・列描画が体感待ちを作ると確認した場合のみ。DB／ネットワーク待ちなら先に対象期間・サーバページ・安定順序を改善する。本番記録、氏名や給与の取得は不要。
3. **比較方法（将来のみ）**：同じproduction build条件・同じ合成500/2,000件、ページ50/100件、5/12/24列を用意。権限による列の違い、未設定、長文・日本語を混ぜる。既存のルートと遅延importしたCommunity候補で、①初回のルート固有JS（転送圧縮後の差、共有チャンクと二重計上しない）、②同条件の検索／列ソート／詳細復帰の入力から描画p95、③スクロールでの長いフレームとDOM行数、④読み取りAPIの呼出数/転送量を分けて記録。390・タブレット・1440・実効1920/3840、200%文字、キーボードとスクリーンリーダーを代表条件で確認。現在のGrid追加gzip・p95は未実測。候補を今回インストールしたかのようなサイズ予測はしない。
4. **採否の目安（製品SLAや新しいCIではない）**：対象操作のp95が200msを超える既存の遅延に対し、同じ件数・条件で少なくとも20%かつ50msの体感改善、または同等の明確な業務時間短縮を再現できること。非対象画面の初回JSにGridを含めない。対象画面のモバイル初回表示が10%を超えて遅くなる、200%文字で操作欠落、操作回数増、戻り位置・権限・選択対象の変化のどれかがあれば採らない。数字は将来の意思決定の目安であり[公式性能推奨](https://mui.com/x/react-data-grid/performance/)の保証値ではない。この条件が来ない限りスパイク・新CI・有償版・新設計サイクルは不要。
