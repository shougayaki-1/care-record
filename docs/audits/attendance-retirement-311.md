# 勤怠・給与の旧手続の整理（#311）

[#833](https://github.com/shougayaki-1/care-record/pull/833) は、通常の職務権限・勤務・給与の書き込み先を配備し、旧Web向け関数241本の実行権限を停止した。ここでは配備後に、旧クライアント用の手続と、その手続だけが使っていた内部処理を前進migrationで撤去する。事業所別の移行や初回操作は発生しない。

- [利用手順](../attendance-and-payroll.md)
- [変更前後の受入と復旧方法](attendance-normal-acceptance-281.md)
- [定期処理の観測方法](attendance-normal-recalculation-455.md)
- [配備手順](../deployment-runbook.md)

## 撤去の条件

[20270101014463](../../supabase/migrations/20270101014463_retire_superseded_attendance_operations.sql) に、削除する関数のスキーマ・引数型と更新前の定義のハッシュを列挙した。公開スキーマの165本と、旧初回設定、本人登録、職務の個別決裁等だけに使っていた内部関数28本を撤去する。残る旧公開関数76本は引き続きクライアントから実行できない。

同じ署名でも定義、所有者、実行権限が変わったとき、新しい呼び出しやオブジェクト依存が見つかったときは中断する。関数同士が依存する場合は呼び出し元を先に外す。[PostgreSQLの依存管理](https://www.postgresql.org/docs/17/ddl-depend.html)に加えて、関数本文、動的SQL、現行の呼び出し元、通知、MCPと定期処理も照合する。個々の削除には [DROP FUNCTION … RESTRICT](https://www.postgresql.org/docs/17/sql-dropfunction.html) を使う。最後の照合で失敗した場合も、撤去をまとめて取り消す。過去のmigration、手動登録した定期処理、原本や履歴の行を変更しない。

## 後継と保全の責任

| 担当 | 日常業務と再読 | 残す根拠 |
|---|---|---|
| #509・#510・#284 | 通常の事業所設定、職員名簿、アカウントの職務と担当範囲を変更し、`read_attendance_settings` と `read_attendance_access` で再読 | 過去の本人紐付け、職務の付与版、署名、失効、在籍・配属の有効期間。旧承認主体を通常権限に自動変換しない |
| #288・#291・#292・#299 | 提供・内勤の正本、`record_attendance_event`、`close_attendance_period` から実績・月締めを再読。本人には `read_attendance_own_closes` | 承認した原本、訂正、休暇、署名済みの締め、勤務区間と過去の本人開示。再署名せず、失効後の閲覧は拒否 |
| #573・#301・#305・#306 | 給与条件・対象者を確認し `apply_payroll_operation` で操作。`read_payroll_target` と `read_payroll_statements` で版を区別して再読 | 当時の規程・端数、確定給与、明細、公開、差額と発行・取得の記録。同じCSVを取得しても新規発行しない |
| #286・#300 | OAuthの本人同意と目的に限った `read_mcp_attendance_review`、勤務予定・上限の集計と通知 | 目的別の同意、撤回、本人と事業所、複数拠点の過去の根拠、制限した集計先。MCPから確定・出力・送信を許可しない |
| #455・#282 | 対象の変化を拾い `private.attendance_recalc_run` に集約。再確認は `read_attendance_recalculation` | 確定版と観測の履歴。同じジョブを再登録せず、旧世代から確定版を書き換えない |

旧公開関数のうち、読取・履歴52本、過去の決裁等の照会8本、他の内部定義が参照する14本、行レベルセキュリティ（RLS）が参照する `read_attendance_v2_self_context` と集計通知が参照する `read_attendance_v2_multi_office_totals` を保持した。履歴に対する未確認の外部読取は存在の有無を断定しない。参照と監査を残す目的で、旧署名をブラウザー、匿名、サービス、MCPの各ロールへ再付与しない。

旧事業所の状態に関しては [初期の照会制御](../../supabase/migrations/20261222000001_attendance_v2_self_read_foundation.sql) の列権限を保持する。`authenticated` が `office_controls` で参照できるのは `organization_id`、`mode`、`state_version` のみ。本人、給与比較、設定比較の対象はそれぞれのRLSで制限し、いずれも対象外なら行を返さない。41表へのクライアントからの直接書き込みは許可しない。

旧休暇の `attendance_v2_workflow` は履歴の照会だけを受け付ける。`review_attendance_v2_multi_office` も既存の日別版と所定の権限が現在の根拠に一致する場合にのみ照会する。照会時に最新版を作ったり、過去の許可を更新・取り消したりしない。許可された照会は監査する。

## 旧勤怠・給与の41表を保持する理由と後継業務

表名は `private.attendance_v2_` 以下を示す。旧初期設定・決裁の受付は廃止し、旧ワークフローと複数事業所の照会は業務状態を変更せず閲覧監査だけを追記する。過去の署名、承認、発行・取得の根拠と、それらを結ぶ外部キー、複合型、共有の更新・削除防止処理は維持する。

| 表 | 保持する根拠と通常の後継 |
|---|---|
| `office_controls` | 旧署名の対象版と緊急停止を照合する。現在の利用設定は事業所設定で管理する。 |
| `setup_off_initializations` | 旧手続の参照終了後も、初回停止の署名根拠、事業所ごとの一意な登録版と監査記録を結ぶ。新規設定は事業所設定で行う。 |
| `setup_mode_decisions` | 当時の設定変更の証明と、判定関数が使う決定の複合型を保つ。以後の変更は通常の設定権限で行う。 |
| `formal_mode_decisions` | 旧停止・再開の決定日から本人が確認できる過去の締め月を判定する。現在の停止は事業所設定で扱う。 |
| `formal_mode_confirmations` | 適用記録から当時の確認者と決定をたどる。通常設定に旧確認手順を持ち込まない。 |
| `formal_mode_applications` | 決定が実際に適用された版を特定し、過去の締めの本人照会に使う。 |
| `identity_setup_issuers` | 初回登録の発行者・確認者を当時の雇用・配属版に結ぶ。以後の本人確認は通常の名簿で行う。 |
| `identity_setup_decisions` | 当時の登録対象とアカウント版を特定し、実行記録との対応を保つ。新規の紐付けは名簿で行う。 |
| `identity_setup_consumptions` | 旧手続の参照終了後も、署名済み決定ごとに一度の登録・再紐付けを実行者、時刻、アカウント版で証明する。現在の本人は名簿で確認する。 |
| `identity_onboarding_issues` | 旧非勤務記録の署名者を当時の発行根拠で検証する。現在の名簿から過去の署名者を推定しない。 |
| `privilege_bootstrap_intakes` | 初回責任者の受理資料と検証関数が使う複合型を保つ。現在の職務は通常の権限管理で設定する。 |
| `privilege_bootstrap_cases` | 初回責任者の対象範囲と受理・確認の対応を保つ。新しい担当範囲は職務権限で定める。 |
| `privilege_bootstrap_confirmations` | 責任者の登録と当時の確認者を結ぶ。通常の権限付与で旧確認を繰り返さない。 |
| `privilege_bootstrap_registrations` | 初回責任者の登録が成立した証跡を検証する。現在の権限は通常の所属と職務で判定する。 |
| `privilege_bindings` | 旧確定予定と締めの署名を当時の本人・雇用・配属に結ぶ。現在の所属は通常の名簿で確認する。 |
| `privilege_decisions` | 旧締めの権限付与・取消の根拠をたどる。以後の変更は通常の権限管理に記録する。 |
| `privilege_events` | 当時の権限版と失効時点を旧締め・集計の検証に使う。現在の操作では現行権限も確認する。 |
| `office_grant_cases` | 承認済み単価提案の対象者と発行根拠を照合する。通常の給与設定と資料の開示許可を区別する。 |
| `office_grant_confirmations` | 単価提案の確認者と対象案件を結び、資料照会時に独立した許可の成立を検証する。 |
| `ordinary_payroll_setup_receipts` | 既存の承認済み条件と単価版を照合する。新しい契約条件は通常の給与設定で保存する。 |
| `statement_offers` | 当初提示した算定条件、項目版と初回期間を保持する。新規契約は給与設定から登録する。 |
| `statement_terms` | 新旧共通の契約条件の正本。旧署名と通常の所属版を区別し、契約期間と計算候補に結び付ける。 |
| `statements` | 新旧共通の確定明細と訂正前後の版を保つ。本人・退職者の再読時に公開先と有効期間を確認する。 |
| `statement_events` | 確定、本人公開、発行、再取得を区別して追記する。本人向け資料の許可も該当の公開記録に結ぶ。 |
| `month_close_cases` | 旧締めの署名対象と検証用の複合型を保つ。通常の勤怠締めは対象の勤務期間で行う。 |
| `month_close_artifacts` | 旧確定給与・再締め・本人照会の根拠となる不変版を保つ。新規の締めは勤務期間ごとに版を残す。 |
| `ordinary_payroll_results` | 旧算定結果を給与計算時に照合し、同じ職員・期間の重複計上を防ぐ。 |
| `ordinary_payroll_releases` | 旧給与の公開事実を退職者の再読時に照合する。新しい公開は明細イベントに記録する。 |
| `ordinary_payroll_issuances` | 旧発行者と発行版を再取得・訂正の履歴に結ぶ。新しい発行は明細イベントに記録する。 |
| `ordinary_payroll_retrievals` | 紐付け変更の影響確認に旧取得者と取得時の権限版を使う。新しい取得は明細イベントに記録する。 |
| `ordinary_payroll_revisions` | 発行済みの元版と訂正後の案件を結ぶ。通常の訂正も前版を残して新しい明細で扱う。 |
| `ordinary_adjustment_releases` | 旧差額の公開事実を元の訂正と発行履歴に結ぶ。通常の再公開は訂正版ごとに記録する。 |
| `ordinary_adjustment_issuances` | 差額CSVの発行者、権限版、要求IDと検証用の複合型を保持する。新規発行は訂正明細から行う。 |
| `ordinary_adjustment_retrievals` | 旧取得手続の廃止後も、差額CSVの取得者、取得時刻、権限版を発行IDごとに証明する。以後は明細イベントに記録する。 |
| `payroll_verifications` | 既存の検証結果と対象期間・給与源・締め版を結び、通常の給与計算で重複を照合する。 |
| `payroll_verification_events` | 検証結果の確定有無を区別し、確定済み期間への重複計上を防ぐ。 |
| `external_payroll_results` | 既存の外部給与結果を雇用主・職員・対象期間ごとに特定し、通常の給与計算で照合する。 |
| `external_payroll_events` | 外部結果の確定事実を照合し、同じ期間の給与を二重に確定しない。 |
| `combined_payroll` | 通算対象の合意版と複合型を旧締めの署名照合に使う。現在の通算は確認済みの雇用主・本人に限る。 |
| `combined_withdrawals` | 通算合意の撤回を検証し、撤回された対象を有効なものとして扱わない。 |
| `combined_allocations` | 通算勤務の事業所別配賦の決定を保つ。過去の締めの照会では当時の勤務日と配賦根拠を使う。 |

既存の `formal_transition_dated` は移行当時の `NOT VALID` を維持した。過去の全行がこの制約で検証済みとはみなさない。

## 更新経路の試験

専用のローカルSupabaseに対してのみ [CIの更新試験](../../.github/workflows/ci.yml) を実行する。手元の現行DBに旧権限を戻さない。

1. 既存407版で `supabase/transition-tests/previous/` の旧動作を検証し、[旧手続での給与試料](../../scripts/db/attendance-transition-fixture.mjs) で公開・訂正・再公開、旧版と差額の発行を行う。異なる事業所と利用者で、承認済み休暇と複数事業所集計の履歴を作る。
2. 同じDBへ #833 の23本を適用し、`pre-retirement/` で撤去前の動作を検証。別の合成事業所で署名済みの月を通常停止まで進め、当時の署名・成果物・監査を保存する。
3. 旧関数を撤去し、当時の2版と差額400円、以前の発行ID・内容、本人と担当の閲覧範囲と失効を確認。[署名の再読](../../supabase/transition-tests/post-retirement/attendance_signed_history.test.sql) で旧月締めの不変性と再開を伴わない本人照会を検証する。[旧照会の検証](../../supabase/transition-tests/post-retirement/attendance_internal_readers.test.sql) は、旧担当と本人の照会、他所と失効の拒否、既存根拠の不一致、業務状態の不変、許可された範囲の監査を確かめる。
4. 別に空DBから再構築し、[旧権限と呼び出しの拒否](../../supabase/tests/normal_attendance_cutover.test.sql)、通常の認可、勤務、給与、MCP、履歴を検証する。画面からの試験は通常の認証・原本・承認から始める。

### 旧履歴のある独立DBでの確認

2027年1月1日に、撤去用SQLのSHA-256が `37f062c73110f3d185645054a37faba3bba1a1b511c0de07365aef10d2a84256` の版を専用の合成環境で検証した。

- 署名の確認に使う最後の関数の定義変更、所有者専用権限の変更、DBが追跡する依存の追加、関数本文からの呼び出し追加を個別に試した。4条件とも、撤去対象193本と照会用の2本の元定義と権限がすべて戻った。
- 正常時は対象41表のうち21表に126行がある状態で実行した。比較した320表1,490行、対象外1,265関数の定義と権限、RLS、制約、トリガー、索引が一致した。旧確定給与の2版、差額、確定シフトと署名済み月締めの再読後も一致した。これらは合成試料の件数である。

## 適用後

WebとDBの対応を照合し、定期処理が各1件、旧入口・重複が0件であることを読取確認する。本人の給与や支給の操作、実データでの試験は行わない。障害時には旧手続を必要とするWebへ戻さず、このDBに対応する稼働版を選ぶ。定義の修正は新しいmigrationで行い、新たな勤務、承認、給与、監査を削除しない。
