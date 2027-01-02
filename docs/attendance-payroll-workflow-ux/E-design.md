# E｜デザイン・レスポンシブ・視線誘導の独立調査

## 1. 結論と根拠

確認対象：最新main `3304de3` 同一の製品ツリー（監査worktree HEAD `938d1ccc038cee274310e07f5ec6089012e6c347`）。コードと設計文書のみの静的調査。実職員データ・本番DBにはアクセスしていない。端末上の見え方は本監査で実測していない。

重要なのは**現在のMaterialテーマを再設計することではなく、業務の入口・次の行動・画面の主要操作を整理し、既に成立しているUI契約を徹底すること**。白い連続面、カプセル操作、読みやすい文字階層、既存DataTable、権限による表示、2ペイン等を維持する。給与計算や認可・正式処理をデザイン都合で変更しない。

正本の優先順位：
1. 最新の利用者指定および現行の正式業務契約。
2. `docs/ui-system.md` と `src/theme.ts`。第5版の4px角丸等より新しく、デザインの現行正本。青囲み＋左濃青線の禁止もここに明記。
3. `docs/ui-ux-final-v5/workflows-and-access.md` など第5版の業務・画面分担・状態復帰契約。
4. 現行の各コンポーネントと画面実装。以前のHTMLモックはデザイン正本ではない（`docs/ui-ux-final-v5/README.md` の2027-01-02追記参照）。

### 既実装・維持する部分

| 項目 | 実装根拠・判断 |
|---|---|
| 白い連続面、ヘッダー/ナビ/本文の一体感 | `src/theme.ts`、`src/components/ui/Layout.tsx:13–57`（PageLayout/PageBody）、`src/components/layout/AppLayout.tsx:714–761`。右・下の青灰の余白を復活させない。セクションは罫線・余白で区切る。 |
| 主要操作・文字階層 | `Layout.tsx:68,109–114`：ページ見出し18px/500。テーマh5の約24.8pxは数値等に意味がある場面で使用され、ページ名の一律拡大は不要。本文16px、補助14px、caption13pxを基本。 |
| ナビゲーション | `AppLayout.tsx:66–67,556–575`：展開246px/縮小72px、行48px、本文16px・カテゴリ14px。選択は淡いカプセル背景、適切な現在地表示。携帯では既存drawerを利用。 |
| 選択/ボタン/フォーム | テーマのカプセル999px、複数行入力12px、独立選択カード16px、ダイアログ20px、表/作業領域0px。ボタン/入力40px、タッチ48px。行52/58px、タッチ56/64px。全面を白カードやバッジの羅列に戻さない。 |
| 既存DataTable | `src/components/ui/DataTable.tsx:19–127`：通常の表、意味のある名前付き操作、選択状態、子ボタンのイベント伝播制御、狭幅では任意のmobileCardRender、表コンテナの水平スクロール・キーボード対応。 |
| 日々の勤怠と締め | `WorkExplorer.tsx:128–210,285–344,639–700`：日々の確認・期間締め・勤務実績を区別、職員別詳細を選択読込。実日付、過去未処理/未来予定/実際の未来休暇などを区別。締め状態は選択職員の選択期間にのみ表示。 |
| 給与の次工程・詳細 | `PayrollRegisterPage.tsx:281–483`、`PayrollTarget.tsx:183–259`：状態と次の操作を提示、支給対象期・情報未設定/確定済み/未公開を区別。正式処理のガード・権限・実計算結果を維持。 |
| 設定・職員管理 | `AttendanceSettingsWorkspace.tsx:79–135` と `PeopleDirectory.tsx:46–101`：横タブ、直接編集、職員/アカウント/ロール、選択中の職員と設定への再利用導線。 |
| 原本と承認 | `ReportsClientPage.tsx:706–740,786–798,838`：選択原本と承認、検索・フィルター・操作。正式承認や差戻し理由を簡略化の名目で消さない。 |

## 2. 残差と最小改善（今回の設計に反映）

| 優先度 | 根拠 | 問題・最小対応 |
|---|---|---|
| P1 | `src/features/people/PeopleDirectory.tsx:82–87` | 職員/アカウント/ロールの選択行に3px左縦棒、選択でprimary.main。最新指示と不整合。左棒・選択時の部品由来の囲みは廃止し、淡い選択背景＋文字の強弱・aria-current等で選択を示す。キーボードフォーカスの輪郭は維持。 |
| P1 | `src/components/shifts/ShiftCalendarViewer.tsx:275` | シフト選択にも左濃青縦棒が残る。上と同様に統一。業務上のシフト識別色・タッチ/フォーカスは別契約として維持。 |
| P1 | `src/app/app/attendance-v2` 配下の `PayrollRegisterPage.tsx:439–441` | 月内に未確定対象と未公開対象が混在すると、一覧に2つのfilled主要ボタンが同時表示される。工程を選ぶ視点では主要1つに絞る（他は副次操作）。給与確定と明細公開は別の正式処理で、統合ボタンにしない。 |
| P1 | `WorkExplorer.tsx:639–700` | PCのカレンダー＋日詳細は既に2ペイン。狭幅では職員一覧→職員詳細は成立するが、カレンダー＋日詳細は縦積みで長い。主要日別操作を視覚的に優先し、同じ日選択/URL/戻り契約のままスマホは日詳細を主表示する方法を採用する。別データ層/別実装は不要。 |
| P1候補 | `WorkExplorer.tsx:639–654` | 期間締め詳細が日々の確認でも上部に来る。日常の要対応確認と締めが再び混同される可能性。現在の3モードを活かし、日々の確認は当日/対象日の状態と次の操作、期間締めモードは締め可否と実期間を最優先。全てのモードに完全な締めUIを重複表示する必要はない。締め状態自体は消さない。最終モック比較で判断。 |
| P2 | `ReportsClientPage.tsx:209,706–709` | 提供記録レビューのwide判定がviewport 88remに基づく。ナビ展開・縮小で実効作業幅が変わるため、モックではコンテナ幅契約とする。製品修正は実測で不足を認めた場合のみ。 |
| P2 | `src/app/app/shifts/manage/page.tsx:264–282,338–370` | シフト管理にPDF/Google全同期等の低頻度操作が並ぶ。モバイル上部が複数行になる。発生頻度が限られるものを「その他」等に整理し、シフトの通常作成/閲覧を優先。権限、進捗、失敗時の通知・再実行手段は維持。 |
| P2 | `ManualPrimitives.tsx:68,103`、`ManualDemos.tsx:155` | マニュアル内の通常案内にも青背景・左縦線の例が残る。通常案内はテキスト・罫線へ。チュートリアルの指し示しと実際の警告は必要なフォーカスを残してよいが、その見た目を通常業務ページの状態表示に流用しない。 |
| P2 | `Layout.tsx:109–114`、`WorkExplorer.tsx:722` | InnerPageHeaderはh6既定のため見出し階層が揺れる画面がある。表示サイズは現行18px、意味上はルートにh1を1つとし、部品ごとにh2以下を使う。 |

上記以外の白面・日付格子・表の境界を機械的に変更する必要はない。新しいモックの品質改善に関係しないP2は、実装時の通常判断に留める。

## 3. 主要画面の視覚契約

共通の順序は「ページ名 → ページ内の業務切替 → 対象期間/絞り込み → 主な状態・次の行動 → 作業面」。対象者・期間・状態を読み直さないと次に進めない構造は避ける。正常な状態は短いテキスト1行程度。エラー・差戻し・不足情報にだけ、理由と具体的な次の行動を表示する。

| 画面 | 最初に理解する情報・主操作 | PC/中大型画面 | スマートフォン |
|---|---|---|---|
| マイ勤怠 | 対象月、予定/実績、要対応。シフトと給与明細への既存タブ | 月間カレンダー＋日別詳細。予定/実績の文字区別。過去/現在/未来の意味が明確 | 月間を初期表示。日付タップで同じ選択日の詳細を主表示、戻って月・日選択保持。一覧ビューも残す。 |
| 勤怠管理（日々） | 職員/対象月、対応が必要な日と理由、対応へ進む | 検索/状態フィルター付き職員一覧、選択後に月間と日詳細。未承認原本への正しい導線、不要な手動確認なし | 一覧→職員→該当日の順。対象職員・期間・日を再選択しない。タスクの入口を更新アイコンなどの補助操作で押し下げない。 |
| 勤怠管理（期間締め） | 対象職員の正確な締め対象期間、状態・保留理由、締めの明示操作 | 期間の状態・主操作を上に置き、関連日と原本を必要時確認 | 期間と職員名・状態・締め可否が先。正式締めは明示的な文字ボタン、理由詳細・履歴は必要時。 |
| 勤怠管理（勤務実績） | 対象期間、実働・予定、日別実績 | カレンダーと一覧を切り替え、日詳細で原本/計算/履歴の必要な情報 | 日付・実働・状態を見せ、日詳細へ。幅を超える正式な表は局所水平スクロール、ページ全体はスクロールさせない。 |
| 給与管理 | 選択月の処理対象者、成立/保留/確定/公開と実際の次工程 | 一覧＋選択職員の詳細。給与期間（名目と入退職で異なる実対象期）と確定額/計算中を区別。詳細上部に主操作、根拠・勤務実績・履歴へ | 一覧→詳細。金額/期間/状態/次の操作を先に表示、詳細項目は区切りで整理。正式確定/公開をアイコンだけにしない。 |
| 職員・アカウント管理 | 選択視点・対象者・検索、対象者の実務属性 | 職員/アカウント/ロールのタブ、一覧＋詳細。選択職員を維持した給与条件/権限編集。異なるデータ正本は統合しない | タブ→一覧→詳細。戻りでフィルター・位置を保持。給与権限のない人に給与情報を隠す（モックも権限を切替）。 |
| 勤怠・給与設定 | 勤務規則/休日等、給与条件、運用の直接編集。現在値・適用日が分かる | 既存4タブを必要な権限で表示。作業幅は概ね900px。職員選択・現在値・編集節を自然な順序で。 | 選択対象と設定タブを保持、フォーム項目を適正に縦並び。タブが多いなら横スクロール。重い設定ハブと再選択を作らない。 |
| 提供記録一覧/承認 | 状態フィルター、原本の内容、承認/差戻し | 原本一覧とレビュー詳細、必要な同時比較。承認は原本の正式処理、給与/勤怠の別の承認を作らない | 一覧→原本詳細、正式操作の前に対象・内容・判断理由を確認、戻り位置を保持。 |
| シフト管理 | 日/週/月・対象職員、予定の表示・作成 | カレンダー詳細2ペイン、既存シフト色を意味ある範囲で使用 | カレンダーと選択日詳細、主要作成を見つけやすく、低頻度の出力/同期は別グループ。 |
| 記録作成・自分の履歴 | 誰の何の記録か、次の入力、既存記録の日付・状態 | 大きな独立選択肢と自由記述、必要な検証のみ。履歴は既存独立カードも許容 | 独立選択カードは大きいタップ領域、textarea12px。表への一律変更はしない。 |
| 統計・利用者管理 | レポート条件と主要指標/対象者 | 既存DataTableや集計グラフを維持。大画面で複数列を比較 | 縦積み、実業務を損なう列の省略は避け、必要なら横スクロール。 |

### 「主要操作1つ」の範囲

画面・選択職員・工程ごとに**何を進めるか**を示す。未処理の日と次の工程が複数ある場合、全体でボタンが1個という意味ではない。主要＝塗りつぶしブランド青、副次＝アウトラインまたはテキスト。前後月・再読込・日時の編集等の明確な操作だけアイコン、ラベル/Tooltip/aria-label必須。承認・差戻し・勤務確定・給与確定・公開・退職など重要操作は内容が分かる文字付き。実際の警告・不足のみ意味色。危険操作を「次へ」等に言い換えない。

## 4. 実効作業幅によるレスポンシブ

物理解像度だけで判定しない。ブラウザの実効CSS幅から、ナビ246px（縮小72px）・余白・スクロール欄を除いたコンテナ幅に基づく。以下は既存構成の実用的な継承値であり、全画面に一律適用しない。

| 領域 | 閾値の現行根拠・比率 |
|---|---|
| 勤怠の月間と日別詳細 | `WorkExplorer.tsx:655–700`：62rem以上、約1.5:1。88rem以上に既存の一覧情報がある場合だけ職員一覧も表示できる。選択職員の個別読込を続け、全員詳細を先読みしない。 |
| 給与の一覧と詳細 | `PayrollRegisterPage.tsx:416–483`：63rem以上、1.15:1。左は既存表（min-width520px）、右は薄い灰色の境界。幅不足時は狭い2ペインを押し通さず一覧→詳細。 |
| 職員・アカウント・ロール | `PeopleDirectory.tsx:46–101`：46rem以上、一覧30%（最小15rem）と詳細。狭幅は一覧/詳細切替。 |
| シフト | `shifts/manage/page.tsx:386–406`：58rem以上、カレンダー:選択詳細=約2:1、詳細最小18rem。 |
| 読み物・設定 | 既存の最大900px前後を優先。4Kの幅一杯に入力欄を拡張しない。 |
| 提供記録 | 現行はviewport 88rem。実効幅を確認して必要に応じてcontainer判定へ。他画面の閾値を機械的にコピーしない。 |

4K（物理3840px）でも200%表示なら実効幅約1920px、150%なら約2560pxを想定。4Kだからと3～4ペインを強制しない。大きい画面の価値は業務上必要な隣接情報、比較可能な列、読みやすい*同時表示*。未取得の情報のためだけに広幅でAPIを追加呼出ししない。

### データ取得・ページネーション契約

- 提供記録の既存サーバページングと勤怠の既存RPCページング（12件）を維持。ユーザーが切り替えたページの選択復帰も維持。
- 給与管理は現在、認可した選択月のレジスターを取得してクライアント表示を12件で区切る（`PayrollRegisterPage.tsx:48,84,113`）。全表がサーバページングという事実ではない。新設計は大規模なDataTable/給与読取層の再構築やData Grid導入を要求しない。
- 選択職員/原本の詳細を必要時取得する。ページ上の集計件数で全事業所の未取得件数を推測表示しない。広幅だけの余白埋め・N+1取得禁止。

## 5. モックのためのCSS共通契約（製品側は現行MUI正本を再利用）

`src/theme.ts` に沿う代表値。CSSは独立HTMLモックの表現専用であり、製品での第2テーマ化を意図しない。

| 用途 | 値 |
|---|---|
| ブランド / hover / 選択 | #2255CC / #1B44A3 / #E0E9FD |
| 本文 / 補助 | #202124 / #60646D |
| 白作業面 / hover / 表見出し | #FFFFFF / #F4F7FC / #F9FAFC |
| 区切り / 行境界 / 入力枠 | #DFE3EB / #E9ECF2 / #80868B |
| エラー / 重要警告 | #B3261E / #805500 |
| canvas（限定使用） | #F6F8FC。アプリの全面背景や左右・下の余白に戻さない。 |
| 角丸 | 単行入力・ボタン999px／textarea12px／独立選択16px／dialog20px／通常作業面0px |
| 文字 | タイトル18px/500、節17px/500、通常16px、補助14px、caption13px |
| 操作 | PC40px、タッチ48px。矢印/編集等のアイコンにも必要な押下領域 |

```css
:root {
  --primary:#2255cc; --primary-hover:#1b44a3; --selected:#e0e9fd;
  --ink:#202124; --secondary:#60646d; --surface:#fff;
  --hover:#f4f7fc; --border:#dfe3eb; --row:#e9ecf2; --input:#80868b;
  --error:#b3261e; --warning:#805500; --control:40px; --table-row:52px;
}
* { box-sizing:border-box; }
body { margin:0; color:var(--ink); background:var(--surface);
  font:400 16px/1.5 Roboto,"Noto Sans JP",system-ui,sans-serif; }
h1 { font-size:18px; font-weight:500; }
h2 { font-size:17px; font-weight:500; }
small,.support { color:var(--secondary); font-size:14px; }
.app-header { background:#fff; border-bottom:1px solid var(--border); }
.workspace { display:grid; grid-template-columns:246px minmax(0,1fr); }
.navigation { border-right:1px solid var(--border); }
.navigation a { display:flex; align-items:center; min-height:48px; padding:8px 16px;
  border-radius:999px; color:var(--ink); }
.navigation a[aria-current="page"] { background:var(--selected); font-weight:500; }
.main { min-width:0; padding:12px; background:#fff; }
.section + .section { margin-top:16px; padding-top:16px; border-top:1px solid var(--border); }
button,.button,input,select { min-height:var(--control); font:inherit; border-radius:999px; }
button,.button { font-weight:500; padding:8px 16px; }
.btn-primary { background:var(--primary); color:white; border:1px solid transparent; }
.btn-primary:hover { background:var(--primary-hover); }
.btn-secondary { border:1px solid var(--input); background:#fff; color:var(--primary); }
.btn-text { border:1px solid transparent; background:transparent; color:var(--primary); }
textarea { border-radius:12px; min-height:96px; font:inherit; }
input,textarea,select { border:1px solid var(--input); padding:8px 12px; }
.icon-button { width:var(--control); min-height:var(--control); padding:0; }
button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible {
  outline:3px solid var(--primary); outline-offset:2px;
}
.tabs { display:flex; overflow-x:auto; border-bottom:1px solid var(--border); }
.tabs button,.tabs a { border-radius:0; background:none; border:none;
  border-bottom:3px solid transparent; white-space:nowrap; }
.tabs [aria-selected="true"], .tabs [aria-current="page"] { color:var(--primary);
  border-bottom-color:var(--primary); font-weight:500; }
.row { min-height:var(--table-row); border-bottom:1px solid var(--row); }
.row[aria-current="true"],.row[aria-selected="true"] { background:var(--selected); font-weight:500; }
.work-container { container:work / inline-size; }
.payroll-container { container:payroll / inline-size; }
.pane-grid { display:grid; grid-template-columns:minmax(0,1fr); }
@container work (min-width:62rem) {
  .pane-grid { grid-template-columns:minmax(0,1.5fr) minmax(0,1fr); gap:16px; }
  .detail-pane { border-left:1px solid var(--border); padding-left:16px; }
}
@container payroll (min-width:63rem) {
  .pane-grid { grid-template-columns:minmax(0,1.15fr) minmax(0,1fr); gap:16px; }
  .detail-pane { border-left:1px solid var(--border); padding-left:16px; }
}
@media(max-width:899px) { .workspace { grid-template-columns:minmax(0,1fr); }
  .navigation { /* モバイルdrawerの既存表示状態に従う */ } }
@media(min-width:900px) { .main { padding:24px; } }
@media(any-pointer:coarse),(hover:none) { :root { --control:48px; --table-row:56px; } }
.error { color:var(--error); }
.warning { color:var(--warning); }
```

モックにも青囲み＋左青棒、情報の囲みカードの多用、常時色付きステータスバッジを入れない。構造上の灰色境界、タブの選択下線、フォーカス輪郭は許容。実際の危険/警告は色と文字を併記。給与金額、本人名、正式記録は架空値に限る。正式権限/確定は合成表示であり、製品動作と混同しない。

## 6. アクセシビリティと最小検証

- 標準HTMLのリンク・ボタンを意味に沿って使う。同ページ内タブはTab/TabPanel等の適切な関連、別ルートへのリンクは現在地を明示。押せない表の行を主要操作としない。選択を背景色だけで表現せず、選択状態・文字・操作名を利用する。
- 通常文字色と白のコントラスト16.10:1、補助文字色5.93:1、ブランド青の塗りつぶし/白文字6.48:1、濃青/選択背景7.18:1、入力枠/白3.68:1（テーマ記載RGB値からの計算。実画面や全状態の適合確認ではない）。本文・重要ラベルの薄い灰色化は禁止。
- 48pxタッチ領域、キーボードフォーカス、Tab移動、操作ラベル、長文の折り返し、画面拡大、ローカルスクロール、戻り位置/選択保持。フォームや日付格子を幅不足のため押し潰さない。
- viewport 320で200%文字拡大、390、768/1024、1366/1440、CSS実効1920/2560を代表条件にする。カレンダーの7列の最小幅（現行約309px）や正式な表の水平スクロールを許容し、画面全体の横溢れは避ける。実端末のタッチ、native月入力、スクロール位置は実機未確認。
- 代表業務：①過去未承認/必要日を選択→原本→戻る、②正常日と予定のみ未来・未来休暇申請の識別、③給与保留→正確な期間の勤怠/設定→戻り→権限ある次工程、④職員一覧→詳細/給与条件→戻る、⑤提供記録の原本承認/差戻し。合成で操作検証する。権限なし状態も代表確認し、全画面×全条件の総当たり試験や常設スクリーンショットCIは追加しない。

**総合評価：** #874までに視覚基盤、日常と期間締めの区別、給与の次工程、共通エディタは既に大きく改善。新設計・モックではその基盤を上書きせず、業務上の主操作の優先順位とモバイルの日詳細/戻り導線を明確化する。残存左青線と複数主要操作等だけを具体的な小修正として管理。色・テーマ・レイアウト/データ取得の全面再構築は不合理。
