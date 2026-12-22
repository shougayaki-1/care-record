# 参照資料

一次資料・公開された既存正本を優先。2026-12-22 JST照合。規格を満たすことの正式な宣言ではなく、レビュー設計に用いた資料です。

| 出典 | 用途 |
| --- | --- |
| [W3C｜Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/) | A/AAの技術目安。監査は規格適合宣言・全プロセス試験ではない。 |
| [WAIC｜JIS X 8341-3:2016 解説](https://waic.jp/docs/jis2016/understanding/) | ISO/IEC 40500:2012（WCAG 2.0）との整合と国内表記。2.2との差分を別チェック。 |
| [WAIC｜JIS X 8341-3:2016 試験実施ガイドライン](https://waic.jp/docs/jis2016/test-guidelines/) | 対象ページ選定と、試験・結果表記を分離。今回の合成監査は準拠試験ではない。 |
| [WAIC｜ウェブコンテンツのJIS X 8341-3:2016対応度表記ガイドライン](https://waic.jp/docs/jis2016/compliance-guidelines/) | 「準拠」等の表記に必要な試験・公表の区分。 |
| [NPO法人カラーユニバーサルデザイン機構｜CUDとは](https://cudo.jp/?page_id=74) | 色覚多様性、色＋文字/形などの手掛かり。自動シミュレーションは代替ではない。 |
| [Nielsen Norman Group｜10 Usability Heuristics for User Interface Design](https://www.nngroup.com/articles/ten-usability-heuristics/) | 状態通知、現実の業務語、制御、誤り予防、再認、復旧。技術規格ではない。 |
| [Vercel｜Git Configuration](https://vercel.com/docs/project-configuration/git-configuration) | vercel.jsonの枝別前提。ドキュメント限定CIとGit Previewは別。 |

- [W3C WAI｜Focus Not Obscured (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum)、[Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)：見えているフォーカス、24 CSS px・例外と間隔の整理。
- [北海道カラーユニバーサルデザイン機構｜CUDとはどのようなデザインか](https://www.color.or.jp/faq/104-2/)：形や位置等による補助。
- [Gitのデプロイ](https://vercel.com/docs/deployments/git) と[対象リポの配備手順](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/docs/deployment-runbook.md)：GitのPreviewと通常CIの違い。報告書限定でもPreview無発火は自動保証されない。

リポジトリの一次資料: [AGENTS](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/AGENTS.md)、[UI規約](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/docs/ui-system.md)、[UI例外](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/docs/ui-exceptions.md)、[業務意思決定](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/docs/system-decisions.md)、[記録の非同期状態](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/docs/record-async.md)、[勤怠の統合仕様 #281](https://github.com/shougayaki-1/care-record/issues/281)。各PRの閲覧対象は[棚卸し](screen-inventory.md)と[メタデータ](data/audit-metadata.json)を参照。
