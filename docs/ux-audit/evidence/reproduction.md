# 合成の再現方法・証跡

- コミット `ca51f59555e4051d513702203e5d08b783e66d9a` の独立作業コピーと、事前にある依存でStorybookをループバックに限定して起動。既存 `.storybook` のテーマとUIKitを使用。Chromiumの別プロファイルでURLオリジン・HTTP GET/HEADを限定、外部通信、書込み要求、Cookie・認証、DBを全て除外。
- 該当Story IDは [audit-metadata.json](../data/audit-metadata.json) の `evidenceCatalog` を参照。Storybookに当該Storyを指定しCSS幅390/768/1280/1440に切替。Chrome 149.0.7827.55相当、JST、ja-JP、DPR 1。合成だけを用い、公開環境で再現しない。
- 画面のDOMで確認できた値はHTML幅・状態・アクセス名に限定。初回ラッパー固定幅、Storybook内蔵axeとの同時実行、Providerなしで描画できない状態も記録し、再検証で数値を上書きせず別ラベルにしました。
- 既存の合成ギャラリーは別のように扱います。Draftは版・DB・認可と接続した証拠ではなく、UI例と状態表現の観察です。実記録を作成/審査/外部送信・実シフト取得・給与試算/出力は実施していません。

## 反証例

**E-STATS-ROUTE／F-01**: 最新mainの統計ページコンポーネント、テーマとToastだけ。アプリ側呼び出しを合成データへ置換し、12月に合成行1件、次の1月の読み込みだけを失敗にする。利用者別を選んで、合成の対象月入力を1月に変更。390/768/1280/1440で、月・タブ・CSVが消え、再試行は残る。成功前の旧CSVは使用不可であることも観察。[390pxの合成エラー](screenshots/e-frame-stats-390.png)。

**E-DATATABLE／F-02**: 最新mainのDataTableを、バックアップの呼出側と同型の構成（クリック可能行・PC用詳細列・モバイルカード、合成1件）に置く。Tabを順に5回、各Enter後の結果文字列を比較。その後ポインタで同じ行を押す。320/390ではlistitem、tabIndex -1、詳細ボタンなしでキー操作は未開、ポインタは開く。768/1280/1440では「表示」があり両方開く。axeにエラーがなくても主要操作は非対称。[狭幅](screenshots/e-backup-keyboard-390.png)／[PC幅](screenshots/e-backup-keyboard-1280.png)。

**E-SHELL-LAYOUT／F-03・04**: main AppLayoutを合成事業所、Viewerを管理画面の表示条件がある固定fixtureとし、外部連携をスタブにする。「提供記録一覧」のクリックで開閉、Tab属性-1・role/aria-expandedなしを4幅で確認。選択中の「今月の記録」にaria-currentがないことをDOMから確認。ナビ操作は合成の現在地だけ、実認可・実所属ではない。

**E-REPORT-FRAME／F-06/F-10を参考にする際**: 初回のStoryラッパーで提供記録一覧が390/768で882pxに広がった。フレームを幅固定して同じmainのRecordListTableを表示すると、320–1440の全幅でdoc幅はviewportと一致し、詳細が可視。Storyの横溢れだけでは製品のreflow違反としない。別の統計試算・シフト全体は実画面で未確認。[実部品390px](screenshots/e-reports-frame-390.png)。

**E-REC-FEEDBACK／F-09**: RecordProvenanceNoticeの取得を合成エラーに固定し、定型注意と下書き/送信が同時に可視でボタン有効であることを4幅で確認。提供記録画面側が状態にかかわらず同じ保存/送信操作を保つことはソース照合。実送信・承認・入力数・操作回数の本番比較なし。

**E-DRAFT-CONFLICT／F-14**: 既存の「訂正の審査：根拠の版変更、操作保留」を390–1440幅で表示。「根拠となる版が変わった」「承認も差戻しもできない」「解消手順を確認」の表示を確認し、当該カード内に具体的な解消導線がないことを目視。拒否下で操作せず、実データの再送・権限確認は行わない。[390px](screenshots/e-draft-conflict-390.png)。

## 画面ファイルの索引

キャプチャはすべてブラウザ枠を除いた架空データの本文のみ。表記された氏名はリポジトリの合成Storyまたは「合成職員」等の明示的な架空ラベルです。

| 画像 | 証跡ID | 区分 |
| --- | --- | --- |
| [e-frame-auth-390.png](../evidence/screenshots/e-frame-auth-390.png) | E-AUTH-LOGIN | mainViewMockedPorts |
| [e-backup-keyboard-390.png](../evidence/screenshots/e-backup-keyboard-390.png) | E-DATATABLE | fixedFrame |
| [e-backup-keyboard-1280.png](../evidence/screenshots/e-backup-keyboard-1280.png) | E-DATATABLE | fixedFrame |
| [e-draft-conflict-390.png](../evidence/screenshots/e-draft-conflict-390.png) | E-DRAFT-CONFLICT | pendingGallery |
| [e-draft-preflight-390.png](../evidence/screenshots/e-draft-preflight-390.png) | E-DRAFT-PREFLIGHT | pendingGallery |
| [e-draft-review-1280.png](../evidence/screenshots/e-draft-review-1280.png) | E-DRAFT-REVIEW | pendingGallery |
| [e-draft-schedule-390.png](../evidence/screenshots/e-draft-schedule-390.png) | E-DRAFT-SCHEDULE | pendingGallery |
| [e-draft-self-390.png](../evidence/screenshots/e-draft-self-390.png) | E-DRAFT-SELF | pendingGallery |
| [e-draft-settings-390.png](../evidence/screenshots/e-draft-settings-390.png) | E-DRAFT-SETTINGS | pendingGallery |
| [e-err-390.png](../evidence/screenshots/e-err-390.png) | E-ERR | mainStorybook |
| [e-import-partial-390.png](../evidence/screenshots/e-import-partial-390.png) | E-IMPORT-PARTIAL | mainStorybook |
| [e-notify-err-390.png](../evidence/screenshots/e-notify-err-390.png) | E-NOTIFY-ERR | mainStorybook |
| [e-frame-provenance-390.png](../evidence/screenshots/e-frame-provenance-390.png) | E-REC-FEEDBACK | mainViewMockedPorts |
| [e-record-390.png](../evidence/screenshots/e-record-390.png) | E-RECORD | mainStorybook |
| [e-record-1280.png](../evidence/screenshots/e-record-1280.png) | E-RECORD | mainStorybook |
| [e-reports-frame-390.png](../evidence/screenshots/e-reports-frame-390.png) | E-REPORT-FRAME | fixedFrame |
| [e-reports-frame-1280.png](../evidence/screenshots/e-reports-frame-1280.png) | E-REPORT-FRAME | fixedFrame |
| [e-roles-1280.png](../evidence/screenshots/e-roles-1280.png) | E-ROLES | mainStorybook |
| [e-frame-shell-1280.png](../evidence/screenshots/e-frame-shell-1280.png) | E-SHELL-LAYOUT | mainViewMockedPorts |
| [e-stats-390.png](../evidence/screenshots/e-stats-390.png) | E-STATS | mainStorybook |
| [e-stats-1280.png](../evidence/screenshots/e-stats-1280.png) | E-STATS | mainStorybook |
| [e-frame-stats-390.png](../evidence/screenshots/e-frame-stats-390.png) | E-STATS-ROUTE | mainViewMockedPorts |
| [e-v2-held-390.png](../evidence/screenshots/e-v2-held-390.png) | E-V2-HELD | mainStorybook |
