# MCPシフト操作の検証範囲（#313）

2026-12-26 に `4cf55ff2` の [登録入口](../supabase/functions/care-record-mcp/index.ts) と既存記録を照合した。全行とも試験時の配備 SHA は未特定。11/23 は完了報告日で、現行版の再試験日ではない。**実運用事業所への新規提供は全行保留**とする。

| 実装済み操作 | 必要な全件権限と期待結果 | 合成検証の参照先 | 認証済み本番のテスト用事業所 |
| --- | --- | --- | --- |
| [list_staff_availability](mcp-staff-availability-176.md) | 閲覧。重複と担当登録を返し、割当は変更しない | [Edge入口](../scripts/security/mcp-shift-read-entry.test.mjs)・[DB](../supabase/tests/mcp_shift_read.test.sql) | 未確認 |
| [propose_shift_change](mcp-shift-change-proposal-177.md) | 閲覧。変更案か対象なしを返し、更新しない | 同じ入口の変更案ケース・[#379](https://github.com/shougayaki-1/care-record/pull/379) | 未確認 |
| [propose_shift_create](mcp-shift-create-179.md) | 閲覧・作成。本人確認後だけ登録 | [作成DB](../supabase/tests/mcp_shift_create.test.sql) | [#170](https://github.com/shougayaki-1/care-record/issues/170) 11/23 作成成功 |
| prepare_shift_update | 閲覧・編集。確認した版だけ変更 | [変更DB](../supabase/tests/mcp_shift_update_confirm.test.sql) | #170 11/23 変更成功 |
| prepare_shift_cancel | 閲覧・編集で取消。削除は別権限 | [取消DB](../supabase/tests/mcp_shift_cancel_confirm.test.sql) | #170 11/23 取消成功。削除は対象外 |
| [prepare_shift_updates_batch](mcp-shift-batch-184.md) | 閲覧・編集。選択した案だけ変更 | [一括DB](../supabase/tests/mcp_shift_batch.test.sql) | [#184](https://github.com/shougayaki-1/care-record/issues/184) 11/23 提案2件中1件だけ承認。実Google同期は未確認 |

## 次に確認する差分

既存の[操作別試験](mcp-testing-and-operations.md)は、設定・権限が一致し、候補版と同一の配備 SHA または差分の影響がないことを確認できる場合のみ再利用する。配備 SHA 不明の上表の記録だけでは再利用しない。条件がそろわない場合は、別途承認された合成環境で次を確認する。

- 読取2操作はシフト・人物検索を有効にした全件閲覧者と部分閲覧者を比較し、後者には候補を返さない。対象なしと通信失敗を区別する。
- 作成・変更・取消はそれぞれ提案直後の原本不変、本人のWeb確定後の反映と成功監査を確認。同じ案の再送で反映や成功監査を増やさない。別の案で確定前に権限またはOAuthを失効させ、更新されないことを確認する。
- 一括は選択外・競合・成功を混ぜ、成功分だけ反映する。同期先を模擬して失敗を返し、確定済みの変更が残り、未同期を識別できることを確認する。同期失敗を理由に変更案を再送しない。実Googleへの接続は別承認とする。
