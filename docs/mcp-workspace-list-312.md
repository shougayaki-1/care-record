# MCP の事業所一覧とツール数の照合（#312）

2026-12-20 に Git 基点 `6000218f7504311ea015358500ae3ad3abd67d21` の公開文書、実装、テストをオフラインで照合した。

## 日付と証跡

| 日付 | Git 内で確認した記録 |
| --- | --- |
| 2026-10-27〜29 | [#167 の棚卸し](mcp-inventory-167.md) は、当時の記録取込用ツール3件と接続済みクライアントの3件の宣言を記録している。件数は一致し、`submit_record_candidate` の `send_anyway` の表示に差があった。10月28日には、ステージングで合成事業所の一覧を取得し、再認可に成功した記録がある。 |
| 2026-11-23 | [#171 の運用文書](mcp-testing-and-operations.md) にも、認証済みステージングで合成事業所の一覧を取得した記録がある。 |
| 2026-12-18 | [オフライン契約検査](mcp-testing-and-operations.md) が追加された。既存の [Node テスト](../scripts/security/mcp-contract.test.mjs) は、合成の `tools/list` 応答で35件の期待値を検証する。 |
| 2026-12-20 | [Edge Function の登録名](../supabase/functions/care-record-mcp/index.ts) と [契約検査の期待名](../scripts/security/check-mcp-contract.mjs) は、重複のない35件で一致した。[AI取込手順](ai-import-mcp.md) と #167 に記載された3件も含まれる。3件は取込導入時の記録であり、35件は今回の Git 基点にあるサーバー全体の件数。 |

## 事業所一覧の正常応答

`list_workspaces` は空のオブジェクトを入力とし、所属事業所の `id` と `name` を `structuredContent.workspaces` に返す。`content` には同じオブジェクトを JSON 化したテキストが1件入る。該当する事業所が0件のときは空配列となる。正常応答に公開文書との不整合は見つからなかった。[Edge Function](../supabase/functions/care-record-mcp/index.ts)

既存の合成テストは `tools/list` のメタデータを検証し、[既存の SQL テスト](../supabase/tests/mcp_oauth_revocation.test.sql) は一覧 RPC の成功件数を検証する。[追加の Node テスト](../scripts/security/mcp-workspace-list.test.mjs) は、合成 RPC の結果を使い、複数件・0件・データ未返却（`null`）の正常応答で、構造化データとテキストが一致し、公開するフィールドと順序を保つことを検証する。登録コールバックだけを実行し、SDK・認証・DB・通信は起動しない。

## 未確認の運用事項

[#312](https://github.com/shougayaki-1/care-record/issues/312) には11月20日の一覧エラー、11月21日・23日の成功が記録されている。ただし当時の接続先・配備版・影響範囲が一意にそろわず、原因・恒久解消は確定できない。過去に記録された正常応答は、その時点の試験結果に限られる。現在の到達性と、同時点・同一配備での完全な `tools/list` とクライアント表示の一致は未確認。現在の件数差の有無や理由も未確定。

再発時は、まず [既存のオフライン契約照合手順](mcp-testing-and-operations.md) に沿って、承認済みの合成試験から得た同時点・同一配備の証跡を比較する。オフラインで調べる段階では、既存の証跡が足りなければ未確認のままとし、実接続・権限設定の変更はこの検証に含めない。
