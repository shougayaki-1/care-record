# V5 対象範囲と旧Issueの扱い

基準：2027-01-01 JST、[main 0b7684e9](https://github.com/shougayaki-1/care-record/tree/0b7684e9e824676cfdc32eeba939fc25b69aa7de)。新規起票前の **Open Issue 28件、Open PR 8件（すべてDraft）** を、番号の近さでなく本文の受入条件・関連PR・実装履歴に照らした。以下は全28件と全8件。

**判断：今回の統合先へ全面移管できるOpen旧Issueは0件。今回の置換で閉じる旧Issueも0件。** 設計に部分的に関係するものには接点だけを記載した。実装が既にあること、運用まで完了したこと、未実装の仕様を別Issueへ移管したことを混同しない。全28件とも元のIssueの状態を維持する。

## 旧Issue 全件

|Issue|主分類|V5の接点（移管ではない）|判断理由・根拠|
|---|---|---|---|
|[#823](https://github.com/shougayaki-1/care-record/issues/823)|実装統合済・独立|—|[PR #824](https://github.com/shougayaki-1/care-record/pull/824)で履歴差分のオフライン照合・合成検査・runbookが統合済み。実環境の運用判断は別。DBのIssueをUIの完了として閉じない。|
|[#725](https://github.com/shougayaki-1/care-record/issues/725)|既存PRあり・独立|U2/U5（接点のみ）|[PR #726](https://github.com/shougayaki-1/care-record/pull/726)はモック資料。ChatGPTなどの対応ホスト内カード、処理案と本人確認、非対応ホストへの代替はWeb画面改修に含まれない。|
|[#724](https://github.com/shougayaki-1/care-record/issues/724)|既存PRあり・独立|U0/U2/U5（接点のみ）|[PR #726](https://github.com/shougayaki-1/care-record/pull/726)は資料のみ。文脈別手順、実画面の対象登録、業務を更新しない案内、閉じた後のフォーカス復帰が独立の受入。V5の日別詳細ペインで置き換えない。|
|[#723](https://github.com/shougayaki-1/care-record/issues/723)|既存PRあり・独立|U0/U5（接点のみ）|[PR #726](https://github.com/shougayaki-1/care-record/pull/726)は資料のみ。目的検索、正本のガイドデータ、手順への直リンク、合成デモは新ナビの完成で代替できない。|
|[#572](https://github.com/shougayaki-1/care-record/issues/572)|独立|U1/U2（契約維持）|異雇用主の正式な申告・確認・訂正版が対象。[合成受入記録](https://github.com/shougayaki-1/care-record/issues/572#issuecomment-8065048308)は確認済範囲と越境・算定の未確認を区別。V5で新設・完了扱いしない。|
|[#395](https://github.com/shougayaki-1/care-record/issues/395)|既存PRあり・対象外|—|[PR #545](https://github.com/shougayaki-1/care-record/pull/545)でCI処理の並列化を試行中。計測・試験選択・CI待ち時間は実装チームの別案件。U6にCI増設・再構成を持ち込まない。|
|[#330](https://github.com/shougayaki-1/care-record/issues/330)|主要部分統合済・独立|U3（既存契約維持）|[PR #408](https://github.com/shougayaki-1/care-record/pull/408)で画面転送を縮小、[PR #412](https://github.com/shougayaki-1/care-record/pull/412)で表示確定時のCSV同期、[PR #432](https://github.com/shougayaki-1/care-record/pull/432)でDBの取得項目を限定。[#280](https://github.com/shougayaki-1/care-record/issues/280)・[#283](https://github.com/shougayaki-1/care-record/issues/283)は既にClosed。実測の範囲と独立した取得・集計条件を区別し、UIでは既存CSV列・同じ表示結果・権限を維持。再実装しない。|
|[#324](https://github.com/shougayaki-1/care-record/issues/324)|対象外|—|[PR #407](https://github.com/shougayaki-1/care-record/pull/407)の棚卸し・[PR #410](https://github.com/shougayaki-1/care-record/pull/410)の誤追加防止は統合済。生成物・CLI一時ファイルと歴史資料の取扱いは保守課題。製品資材を削除しない。|
|[#316](https://github.com/shougayaki-1/care-record/issues/316)|対象外|—|MCPの提供条件、再認証、ログ、停止、公開判断が対象。通常メニューから入口を外すことは提供可否の変更ではない。|
|[#315](https://github.com/shougayaki-1/care-record/issues/315)|対象外|—|MCPの業務通知・定期配信の提供条件、停止運用が対象。Webの通知の見た目・ラベルと別。|
|[#314](https://github.com/shougayaki-1/care-record/issues/314)|対象外|U2（境界のみ）|担当範囲の利用者に対するAI候補送信とサーバー認可の契約。提供記録を見やすくするために許可対象を増やさない。|
|[#310](https://github.com/shougayaki-1/care-record/issues/310)|独立|U2/U3（契約維持）|年単位・非定型・フレックスごとの制度・計算根拠と保留条件。新UIの表や設定を追加するだけでは成立しない。|
|[#309](https://github.com/shougayaki-1/care-record/issues/309)|独立|U1（契約維持）|共用端末・NFC/IC照合と打刻の独立拡張。月間カレンダー化に伴う復活・新規実装、早期完了扱いをしない。|
|[#308](https://github.com/shougayaki-1/care-record/issues/308)|既存PRあり・独立|U3（契約維持）|[PR #538](https://github.com/shougayaki-1/care-record/pull/538)は外部給与の受け側照合。導出・送信承認・外部製品対応は給与の表示・CSV導線とは別。外部送信しない。|
|[#307](https://github.com/shougayaki-1/care-record/issues/307)|独立|U3/U4（境界のみ）|利用者別支給枠、超過予測、請求対象外の実負担の業務仕様。利用者名簿や統計を改修してもこの計算契約は引き取らない。|
|[#304](https://github.com/shougayaki-1/care-record/issues/304)|独立|U3（契約維持）|給与試算の隔離、異常検出・人件費予測が対象。表示を改修しても試算を正式額にせず、追加の予測を作らない。|
|[#303](https://github.com/shougayaki-1/care-record/issues/303)|独立|U3/U4（契約維持）|手当配分・交通費・実費の根拠と承認、精算が対象。共通給与条件エディタは制度を追加しない。|
|[#302](https://github.com/shougayaki-1/care-record/issues/302)|独立|U2/U3（契約維持）|法定・独自割増の併給、法定不足、重複除外。意味色・金額表示の整理と新規算式の受入は別。|
|[#298](https://github.com/shougayaki-1/care-record/issues/298)|独立|U1/U2（契約維持）|位置情報・打刻異常の取扱いと同意・権限。既存の中立表示は維持。今回のUIで位置取得を開始しない。|
|[#297](https://github.com/shougayaki-1/care-record/issues/297)|独立|U1/U2（契約維持）|打刻・原本連携、圏外同期の重複防止、共用端末等の業務要求。カレンダーは既存の正本を参照するだけ。|
|[#295](https://github.com/shougayaki-1/care-record/issues/295)|既存PRあり・独立|U2/U3（契約維持）|[PR #528](https://github.com/shougayaki-1/care-record/pull/528)の変形期間・比較計算、制度別閾値・時間配賦は独立。管理画面の変更で正式計算を変更しない。|
|[#289](https://github.com/shougayaki-1/care-record/issues/289)|独立|U2/U4（契約維持）|勤務区分テンプレート、例外候補・不明区間・推定根拠、確定条件。設定ページの直接編集は判断ロジックを更新しない。|
|[#287](https://github.com/shougayaki-1/care-record/issues/287)|独立|U4（接点のみ）|就業規程からMCP/Webで候補・改定差分を作る、合成職員で試算、明示承認、版・権限・競合の再照合を行う。手で設定を直接編集する機能とは別。|
|[#279](https://github.com/shougayaki-1/care-record/issues/279)|独立・部分統合|U1/U2/U3（契約維持）|JSTでの日・週・深夜と給与期間境界の正しさ。[0a9bd699](https://github.com/shougayaki-1/care-record/commit/0a9bd699)、[3d30d965](https://github.com/shougayaki-1/care-record/commit/3d30d965)等に実装済部分あり。カレンダー表示と算定検証を同一視しない。|
|[#278](https://github.com/shougayaki-1/care-record/issues/278)|独立・部分統合|U2/U3/U4（契約維持）|同名・改名職員の不変ID帰属・不明出典の取扱い。[PR #396](https://github.com/shougayaki-1/care-record/pull/396)・[PR #405](https://github.com/shougayaki-1/care-record/pull/405)に成果あり。新しい職員・月引継ぎで氏名をキーにしない。給与集計の正確性の完了は認定しない。|
|[#155](https://github.com/shougayaki-1/care-record/issues/155)|対象外・部分統合|U0–U6（権限契約維持）|失効・脱退・担当範囲のサーバー・実DB認可。[PR #716](https://github.com/shougayaki-1/care-record/pull/716)は対象経路を補うがIssue全体の正式受入ではない。非表示をアクセス拒否の証拠にしない。|
|[#152](https://github.com/shougayaki-1/care-record/issues/152)|対象外・部分統合|—|外部checkpointとの週次照合・権限分離・運用証跡。[8c64e146](https://github.com/shougayaki-1/care-record/commit/8c64e146)等に先行成果がある。今回、実監査の確認や設定変更はしない。|
|[#150](https://github.com/shougayaki-1/care-record/issues/150)|対象外・部分統合|—|監査アーカイブの全量保全・外部保管と復旧。[PR #157](https://github.com/shougayaki-1/care-record/pull/157)等に先行成果あり。UIとは別の運用受入をすり替えない。|

**件数の読み方：** 全面包含0・旧設計の完全置換0。既存Draftと直接関係するOpen Issueは6件（#723–725／#726、#295／#528、#308／#538、#395／#545）。これは独立課題との重複分類で、28件へ加算しない。部分実装や資料だけでは完了にしない。#823は本体の実装・手順がマージ済みの代表例だが、DBの独立課題として本作業で閉じない。#330も既存成果を前提にし、刷新のU3に取り込み直さない。

## 既存Open PR 全8件：変更・マージ・Closeしない

|PR|位置付け|
|---|---|
|[PR #827](https://github.com/shougayaki-1/care-record/pull/827)|確定業務仕様Q1–87・D1–4の資料。既決の業務仕様の出典であり、第5版の視覚・配置の正本ではない。過去の操作配置だけを復活させない。|
|[PR #726](https://github.com/shougayaki-1/care-record/pull/726)|操作ガイド3件のための独立した資料。マニュアル機能そのものやV5実装済みの証明ではない。ガイド記事・MCP AppsをU0–U6へ吸収しない。|
|[PR #717](https://github.com/shougayaki-1/care-record/pull/717)|旧初期設定の合成試験の診断だけを行うDraft。製品の着手条件にしない。#711とともに無断統合・廃止しない。|
|[PR #711](https://github.com/shougayaki-1/care-record/pull/711)|正規認証を使う旧初期設定の試験。旧機構をUIへ復活させる設計資料ではない。|
|[PR #545](https://github.com/shougayaki-1/care-record/pull/545)|CIの起動・依存準備の並列化。#395の担当に残し、U6の既存CI利用と分ける。|
|[PR #538](https://github.com/shougayaki-1/care-record/pull/538)|#308の外部給与受け側照合。Webの給与画面統合から本物の送信を追加しない。|
|[PR #531](https://github.com/shougayaki-1/care-record/pull/531)|旧監査の資料。過去の発見・出典として保持。旧画面数や全改善案を今の未実装要件に加算しない。|
|[PR #528](https://github.com/shougayaki-1/care-record/pull/528)|#295の変形期間比較と適用根拠。別枝がbaseのDraft。UIの親やU2/U3への付け替え、マージ、Closeは行わない。|

## 既に閉じた改善・マージ済み実装

- **旧改善 [#729](https://github.com/shougayaki-1/care-record/issues/729)～[#772](https://github.com/shougayaki-1/care-record/issues/772)：44件すべてCLOSED/COMPLETED**（各IssueをGitHubから再取得）。[PR #773](https://github.com/shougayaki-1/care-record/pull/773)、[PR #774](https://github.com/shougayaki-1/care-record/pull/774)、[PR #776](https://github.com/shougayaki-1/care-record/pull/776)はいずれもマージ済み。これは今回閉じた件数ではない。例えば [#739](https://github.com/shougayaki-1/care-record/issues/739) モバイル行の意味構造、[#745](https://github.com/shougayaki-1/care-record/issues/745) 名簿検索からの復帰、[#749](https://github.com/shougayaki-1/care-record/issues/749) 狭幅での月締め案内、[#751](https://github.com/shougayaki-1/care-record/issues/751)～[#755](https://github.com/shougayaki-1/care-record/issues/755) 幅別試験・共通UI・枠・角丸の既存成果を回帰基準として再利用する。
- [#233](https://github.com/shougayaki-1/care-record/issues/233)・[#234](https://github.com/shougayaki-1/care-record/issues/234)のニュートラル配色と色だけに依存しない識別は既存成果。[PR #238](https://github.com/shougayaki-1/care-record/pull/238)はマージ済み。[PR #534](https://github.com/shougayaki-1/care-record/pull/534) はCLOSED・未マージの旧監査であり、製品に入ったとはみなさない。
- [PR #826](https://github.com/shougayaki-1/care-record/pull/826)は確定業務仕様。[PR #828](https://github.com/shougayaki-1/care-record/pull/828)–[PR #832](https://github.com/shougayaki-1/care-record/pull/832)、[PR #833](https://github.com/shougayaki-1/care-record/pull/833)、[PR #834](https://github.com/shougayaki-1/care-record/pull/834)はマージ済み。名簿・権限、勤怠原本、給与期と明細、再計算、通常メニュー、旧手続の整理と履歴照会を一から作り直さない。[#281](https://github.com/shougayaki-1/care-record/issues/281)・[#285](https://github.com/shougayaki-1/care-record/issues/285)・[#311](https://github.com/shougayaki-1/care-record/issues/311)は既にCLOSED/COMPLETED。開発用の古い入口を全復活させる根拠にしない。

## 統合元・末尾表記

各Uの「全面移管した旧Open Issue」は **なし**。接点、基盤として再利用する成果、完了・運用が別責務のIssueを別々に記載する。旧Issue・旧製品PRを自動で閉じる参照構文は使わない。過去にclose済みのIssueを新Issueのカウントに含めない。
