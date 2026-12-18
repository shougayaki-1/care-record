# 旧リモートブランチの参照棚卸し（#102）

## 2026-12-18 JSTの読取スナップショット

[main `217fd7f9`](https://github.com/shougayaki-1/care-record/commit/217fd7f98675f405159a69c8c330750cc61a55d7) を比較基準に、GitHubのブランチ一覧を終端まで取得し、各head SHA、比較結果、open PRを照合した。以下はこのPRのための新規ブランチを公開する前の時点であり、以後のブランチ数・削除許可を表すものではない。

| リモートブランチ | head SHA | main基準の先行 / 遅れ | 取り扱い |
| --- | --- | --- | --- |
| `main` | [`217fd7f9`](https://github.com/shougayaki-1/care-record/commit/217fd7f98675f405159a69c8c330750cc61a55d7) | [0 / 0](https://github.com/shougayaki-1/care-record/compare/217fd7f98675f405159a69c8c330750cc61a55d7...217fd7f98675f405159a69c8c330750cc61a55d7) | 保護対象。対象外。 |
| `staging` | [`2d1fa47e`](https://github.com/shougayaki-1/care-record/commit/2d1fa47e59b59fa4bdd23cc24ab592b6ef1a4cad) | [0 / 253](https://github.com/shougayaki-1/care-record/compare/217fd7f98675f405159a69c8c330750cc61a55d7...2d1fa47e59b59fa4bdd23cc24ab592b6ef1a4cad) | mainに包含。外部参照の現行確認なし。保持。 |
| `worktree-office-travel-cost` | [`9fd019eb`](https://github.com/shougayaki-1/care-record/commit/9fd019eb0a3c268a816f3c2b277761b4c49809ad) | [8 / 302](https://github.com/shougayaki-1/care-record/compare/217fd7f98675f405159a69c8c330750cc61a55d7...9fd019eb0a3c268a816f3c2b277761b4c49809ad) | 旧候補で唯一残存。8件の先行履歴。専用worktreeの過去の記録あり。保持・差分確認。 |
| `codex/issue-152-audit-verification` | [`b51bd2cf`](https://github.com/shougayaki-1/care-record/commit/b51bd2cf4d9a186c13be74b6ce9c607292bb03a0) | [24 / 0](https://github.com/shougayaki-1/care-record/compare/217fd7f98675f405159a69c8c330750cc61a55d7...b51bd2cf4d9a186c13be74b6ce9c607292bb03a0) | Draft [#245](https://github.com/shougayaki-1/care-record/pull/245) のhead。対象外。 |
| `codex/issue-210-storage-path` | [`f4fc64c3`](https://github.com/shougayaki-1/care-record/commit/f4fc64c384aeb7190a6abebaa3c90f23a53e9f42) | [6 / 0](https://github.com/shougayaki-1/care-record/compare/217fd7f98675f405159a69c8c330750cc61a55d7...f4fc64c384aeb7190a6abebaa3c90f23a53e9f42) | Open [#212](https://github.com/shougayaki-1/care-record/pull/212) のhead。対象外。 |
| `codex/issue-160-firewall-check` | [`c2fbc1ad`](https://github.com/shougayaki-1/care-record/commit/c2fbc1ad5878a042a5828b946c3c320ac43bf2bd) | [9 / 124](https://github.com/shougayaki-1/care-record/compare/217fd7f98675f405159a69c8c330750cc61a55d7...c2fbc1ad5878a042a5828b946c3c320ac43bf2bd) | 現行open PRのheadではないが、mainにない履歴と差分を保全。今回の旧候補外。 |

- #102 の当初候補13本を今回の一覧と再照合し、残るのは `worktree-office-travel-cost` のみ。履歴コメントにある専用worktreeの状態は2026-11-25時点の証跡。今回の検証用クローンは所有者の実worktree・workerを列挙できない。
- mainの `.github/workflows/`、`scripts/`、`infra/`、`vercel.json` を、旧交通費ブランチ名と旧Firewall確認ブランチ名で検索し、完全名の記述なし。これは外部設定やユーザーの開発環境に参照がない証明ではない。
- GitHub Actions/Terraform中のStagingは主に「GitHub Environment」の選択。Gitブランチと別扱い（[配備運用手順](deployment-runbook.md#読み取り専用のbranch設定確認2026-10-09pr-53)、[バックアップIaC](../infra/terraform/backup/README.md)）。現在のVercel両プロジェクト・GitHub Environmentのbranch rule・外部WIFは未照合。2026-10-09記録は今回の実設定の証拠に再利用しない。

## 削除可否を判定するための順序

1. 対象の完全なrefと現在のSHAを再取得して記録する。スナップショットから変わった場合は、当初候補名の一致だけで続行しない。GitHubのopen PRのhead/base、保護・運用ルールも再確認する。
2. 実際のリポジトリを保有する端末でworktree、ローカルbranch、未コミット変更、実行中・予約のworkerを確認する。別端末がある場合は同様に照合する。非公開パスの公開記録は不要。
3. 必要な変更をレビュー可能な場所で明示して保持し、復元できることを検証する。既存データを別の公開場所へ送信しない。先行履歴があるrefは保存完了までは削除不可。
4. Vercelの配備・alias・branch設定、GitHub Environmentルール、GCP WIFなど、現役の環境から完全refが参照されていないことを権限ある担当者が確認する。権限や証跡不足は「未確認」で止める。
5. 削除対象のref/SHA・保全先・確認結果を #102 に提示し、対象ごとの明示承認を得る。この段階に至っていないため、今回調査では削除、保全用参照の追加、既存設定の変更を行っていない。
