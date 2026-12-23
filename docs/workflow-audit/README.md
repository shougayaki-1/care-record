# CareRecord 業務継続性・画面遷移・コンテキスト維持の横断監査

基点: `ca51f59555e4051d513702203e5d08b783e66d9a`。先行 [PR #531](https://github.com/shougayaki-1/care-record/pull/531) は画面単位。本監査は**処理の起点 → 詳細 → 確認 → 再取得 → 元の作業**に焦点を当てる。既存main・未マージ候補・合成のみ・提案は別々に記録した。アプリは変更していない。

main の画面 40、HTTP補助 13、実装中の新規画面 7。通常のmain遷移は 96、全グラフの棚卸しは 127（機械/直入口、Draft、比較提案を含む）。業務 20 本、評価 208/240項目（適用外を除くと208/226、適用外14、未確認18）。P0 0件・P1 5件・P2 8件・P3 0件。本番・実認証・実給与は未試験。

**読む順番**: [結論](executive-summary.md) → [業務フロー](workflow-inventory.md) → [共通設計](architecture-proposal.md)。各文書は調査結果であり、実装・マージ・本番反映の承認ではない。

| 文書 | 内容 |
| --- | --- |
| [結論](executive-summary.md) | executive-summary |
| [方法・カバレッジ](methodology.md) | methodology |
| [全ルート棚卸し](route-inventory.md) | route-inventory |
| [ナビゲーション構成](navigation-architecture.md) | navigation-architecture |
| [業務フローと操作](workflow-inventory.md) | workflow-inventory |
| [保持マトリクス](context-preservation.md) | context-preservation |
| [処理完了・復帰](completion-and-return.md) | completion-and-return |
| [審査ワークスペース](review-workspace.md) | review-workspace |
| [アクセシビリティとモバイル](accessibility-and-mobile.md) | accessibility-and-mobile |
| [安全設計](security-considerations.md) | security-considerations |
| [指摘一覧](findings.md) | findings |
| [A–Hの比較](design-patterns.md) | design-patterns |
| [共通設計](architecture-proposal.md) | architecture-proposal |
| [実装順](implementation-roadmap.md) | implementation-roadmap |
| [Issue照合・提案](issue-proposals.md) | issue-proposals |


## GenUIデータ
[data](data/)の9 JSON。入口は [audit-metadata](data/audit-metadata.json)。[routes](data/routes.json)・[transitions](data/transitions.json)からネットワーク、[workflows](data/workflows.json)のcurrentGraph/proposedGraphから比較と操作シミュレーター、[context-matrix](data/context-matrix.json)からヒートマップ、[scores](data/scores.json)から業務別評価、[findings](data/findings.json)から重大度、[design-patterns](data/design-patterns.json)と[roadmap](data/roadmap.json)から方式と依存を可視化できる。**レコード・承認結果を復元するものではない。**

[合成観察](evidence/observations.md)・[図](evidence/diagrams/approval-return.md)・[AST参照](evidence/source-anchor-index.md)。画面幅の試験は実機の保証ではない。
