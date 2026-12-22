# CareRecord 全体UI/UX監査

基準: main [`ca51f59555e4`](https://github.com/shougayaki-1/care-record/commit/ca51f59555e4051d513702203e5d08b783e66d9a)（2026-12-22 JST）。この成果物は**画面と業務の監査・改善提案のみ**です。アプリ、DB、権限、監査、データ契約、正式給与、公開環境の変更を含みません。

- [要約](executive-summary.md)・[方法とカバレッジ](methodology.md)
- [画面一覧](screen-inventory.md)・[業務フロー](workflow-analysis.md)・[情報設計](information-architecture.md)
- [デザインシステム](design-system-audit.md)・[アクセシビリティ](accessibility-audit.md)・[モバイル](mobile-usability.md)
- [問題台帳](findings.md)・[改善案とワイヤーフレーム](recommendations.md)・[実装ロードマップ](implementation-roadmap.md)・[Issue候補](issue-proposals.md)
- [再現手順と検証証跡](evidence/reproduction.md)・[参照資料](references.md)

## 機械可読データ

[data/audit-metadata.json](data/audit-metadata.json) に計測条件、分母、ソース全パス、Open PRの変更パス・公開版、証跡IDを収録。
[screens](data/screens.json)・[scores](data/scores.json)・[findings](data/findings.json)・[workflows](data/workflows.json)・[components](data/components.json)・[accessibility](data/accessibility.json)・[roadmap](data/roadmap.json) は同じ schemaVersion とIDを使用します。各リンクや図表はこの台帳を参照。画面別のMarkdownは [画面一覧](screen-inventory.md) から参照してください。

### ChatGPT / GenUIで再利用する場合

- 比較ビューのjoinは `scores.screenId → screens.id`。実ルートのmain/Draft/合成デモと `null` を混ぜて一つの順位にしない。点数の欠測は指標を欠測のまま表示。分母は `audit-metadata.coverage`。
- 重大度は `findings.severity`、確認水準は `findings.status`、稼働本体かは `findings.scope`。3つを同じ列に畳み込まない。問題と施策は `recommendationId → roadmap.proposals.id`。
- ジャーニー図は `workflows.primaryPath / alternatePaths / edges`、構成図は `screens.components → components.id`。画面の写真と改善案は `screens.screenshots`、[ワイヤーフレーム](recommendations.md)、同じIDから表示。
- 施策カードは `phase / priority / estimatePersonDays / dependencies` と受入/検証を一緒に表示。Issue起票や機能の有効化を含意しない。

画像は合成のみ。実職員・事業所・利用者の記録、資格情報、テスト用実ID・通知本文は含めていません。
