# MCP 提供前の判定票（#316）

**判定：未確認の事業所・機能は No-Go。** この判定票は現在稼働中の機能を一律に停止する指示ではなく、新規提供・範囲拡大の判断に使う。[システム方針](system-decisions.md)、[#169 の事業所別方針](mcp-data-policy-169.md)、[既存の検証・運用手順](mcp-testing-and-operations.md)を優先する。照合時のソースは `6000218f7504311ea015358500ae3ad3abd67d21`。配備先の確認は今回行っていない。

## 提供前にそろえる証跡

| 判定項目 | 既存の実装・合成試験の参照先 | 合格条件と証跡の担当 |
| --- | --- | --- |
| 公開契約と業務認可 | [オフライン契約試験](../scripts/security/mcp-contract.test.mjs)、[認可のDB試験](../supabase/tests/mcp_role_security.sql)、[既存証跡](mcp-testing-and-operations.md) | **Care Record提供責任者**：候補版と承認済みの合成環境で、対象クライアントの公開契約と対象機能のアクセス境界が一致する。 |
| 本人確認と接続失効 | [本人確認のDB試験](../supabase/tests/mcp_reauthentication.test.sql)、[OAuth解除のDB試験](../supabase/tests/mcp_oauth_revocation.test.sql) | **Care Record提供責任者**：合成アカウントで本人確認・期限・解除後の挙動が仕様どおりで、MCPのセッション方針とアプリ側の方針を別に記録している。 |
| 診断ログ・業務監査 | [診断ログの試験](../src/lib/ai/mcpObservability.test.ts)、[システム方針 §10](system-decisions.md#10-監査ログ) | **Care Record運用責任者**：候補版で診断ログと業務監査を区別し、機微情報を記録せず、必要な記録の配送・閲覧権限・保持が対象環境で確認できる。 |
| 停止・再開と障害時対応 | [取込設定のDB試験](../supabase/tests/mcp_import_controls.test.sql)、[既存の停止・再開手順](mcp-testing-and-operations.md#段階提供と停止) | **Care Record運用責任者**：個別機能の停止と環境全体の緊急停止を分け、読取り・変更を含む対象範囲、責任者、反映時間、復旧と利用者への連絡手順を確認済み。個別機能での検証だけを全体停止の証拠としない。 |
| 外部AIの処理条件 | [事業所別の提供条件](mcp-data-policy-169.md#2026-11-08-方針決定事業所の選定確認による任意有効化最新) | **導入事業所の連携管理者**：提供先、処理条件、保存地域、保持・削除、二次利用、利用者説明について、対象プラン・設定の証跡を用意する。法務等の判断が必要な事項は担当者へ回し、未決のまま有効化しない。 |

診断ログは業務監査と別です。開始・終了の計測、診断用の識別子の生成、またはログ出力に失敗しても、業務処理を省略・再実行せず、本来の応答を維持します。ログがないことを業務失敗、ログの合成試験を対象環境での配送成功とは扱いません。

担当欄は責任分担を示す。担当者が任命済み、または実運用・提供が承認済みという意味ではない。監査の実運用は #150〜#152、認証境界は #155、既存の通知提供判断は #315 など、関連Issueの証跡を参照し、同じ試験を重複して行わない。

## 記録と再判定

- 事業所・機能・環境・提供先の組合せごとに、対象版、検証層（コード／合成試験／対象環境）、判定日、担当者、証跡、未確認項目と再確認日を既存の管理記録に残す。公開 Issue・PR は個人・事業所を特定しない合否と範囲だけを扱う。
- 未確認項目が残る場合は No-Go。既存の合格結果を再利用する場合も、対象版・環境・設定が今回の判定に適用できることを確認する。
- 接続先・プラン・契約条件、扱うデータ、停止や監査の構成が変わった場合は、対象機能を再判定する。影響を受ける事業所には、既存の手順で変更内容・適用予定・継続利用の条件を知らせる。

今回の独立照合では、オフラインの契約確認器の合成試験が12件合格。表のDB試験は既存の参照先で、今回は再実行していない。実クライアントの接続・本人確認、環境でのログ・停止、事業所の契約・承認は今回未確認。アプリ・運用設定・既定値は変更していない。

## 判定票のローカル照合

`node scripts/security/review-mcp-rollout-evidence.mjs YYYY-MM-DD < evidence.json` は、手元の判定票で同じ提供候補の証跡がそろっているかを照合します。判定日は JST の暦日。成果物の出力は `no_go`（終了 1）または `ready_for_human_review`（終了 0）で、どちらも有効化の承認ではありません。MCP、DB、ログ基盤、外部AIには接続しません。

入力は `version: 1`、`target`、`evidence` のみ。`target` に対象の `revision`（40桁Git SHA）、`environment`（`staging` または `production`）、`scopeAlias`（対象事業所・機能・提供先の非識別別名）、`policyRevision`、`settingsRevision`（設定世代の非識別別名）を記録します。各証跡は未取得なら `null`、取得済みなら同じ `target`、`layer`、`result`（`pass` / `hold`）、`ref`（個別証跡の別名 `EV-1` 等）、`observedOn`、`expiresOn` を持ちます。

| `evidence` のキー | 必要な `layer` |
| --- | --- |
| `public_contract_and_business_access`、`reauthentication_and_revocation`、`log_delivery_and_retention` | `target_environment` |
| `emergency_stop_read`、`emergency_stop_write`、`recovery_and_user_notice` | `target_environment` |
| `external_ai_processing_conditions` | `approved_policy_record` |

コード・合成試験の合格だけでは対象環境の証跡になりません。既存の承認済み確認に複数の結果がある場合は、たとえ同じ実行を参照しても項目ごとに別々の確認記録を付けます。実証跡の原本と参照先、担当者、判定理由は既存の非公開管理記録に保管します。CLIは適用範囲と鮮度を照合しますが、証跡の正当性や提供の承認そのものは確認しません。実データ、アカウント、社名、施設名、自由記入、トークン、配備URLは入力・GitHubに含めません。新規の対象環境試験・権限変更・有効化は別途承認します。
