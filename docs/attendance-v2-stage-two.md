# 勤怠V2　第二段階の技術受け入れ

2026年12月31日（日本時間）。[第一段階](attendance-v2-stage-one.md) を含む [852371de](https://github.com/shougayaki-1/care-record/commit/852371de84fcc18e6fc9a9faf8da99519b633d8b) から、[統合して検証した版](https://github.com/shougayaki-1/care-record/commit/80420c5a7a439823c18d5796ee7c0c03f1115b56) までを照合した。統合後、受け入れ記録とこのブランチの自動配備除外を追加した。アプリ、テスト、DBの内容は検証した版と同じ。

| 判定対象 | 初回の成立 / 未達 / 保留 | 途中 | 今回 |
| --- | ---: | ---: | ---: |
| [#281 の受け入れ台帳](attendance-v2-acceptance-register.md) | 59 / 16 / 64 | 86 / 7 / 46 | 139 / 0 / 0 |
| 対象7件のIssueごとの条件 | 3 / 6 / 18 | 5 / 6 / 16 | 27 / 0 / 0 |

二つの表で条件が重なるため合算しない。以下では過去に成立したものも含め、判定に使った観測結果と、同じ経路や境界を確認できるリポジトリ内の試験を示す。各行のリンクは関連する検査であり、その一つの試験で行内の全操作を再実行できるとは限らない。条件の原文は台帳と各Issueを参照。

## 対象と前提

- [#281](https://github.com/shougayaki-1/care-record/issues/281) の第5・10・11節を対象とした。専用ローカル環境で合成の事業所、職員、権限、規程と業務記録を使用し、画面、認証した操作、保存、別担当の承認、再読込を確認した。時刻や規則の境界には既存の計算関数とSQLの検査も使った。日付や金額、有効期間はすべて試験用の条件である。
- 事業所固有の規程・権限、正式な勤怠の根拠、支給・請求の承認は第8節に従い導入時に確認する。根拠不足時に処理を保留し、既存の承認版を変更しない試験では、保留そのものが期待結果となる。
- 手入力と訪問原本が混在するときも同じ使用者・職員で実働を通算した。帰属未確認の配賦や、単一事業所用の正式給与への自動投入は行わない。変形制等の比較結果は通常制の正式確定に使わない。
- #297 の圏外打刻は暗号化した合成打刻を使う専用ローカルE2Eに限った。既存事業所は初期OFF。実記録、実請求、実支給、外部送信、本番変更は対象外である。

## 変更が重なる箇所

個別の変更は #804〜#820 で確認できる。17本に含まれる変更ファイルの和集合は346件。うち13件はPR間で内容が異なり、9件は各PRの内容を組み合わせた。画面、保存時の型、テスト、配備除外についてはこの統合版を照合先とする。重なる変更を二度適用しない。

| 個別PR | 主な範囲 |
| --- | --- |
| #804・#805・#809 | 事業所別の実働、打刻、提供・請求の照合と提出 |
| #806・#807・#808 | 休暇、上限と担当者の選択、単価・明細の根拠 |
| #810・#811・#812 | 委任と復旧、未解決事項の対応、段階別の決裁 |
| #813・#814 | 本人の同意を伴う照会と改定案の確認 |
| #815・#816・#817 | 通常制の比較、勤務規則、職員ごとの休日 |
| #818・#819・#820 | 退職後の照会、台帳同期と再計算、紐付けの再点検 |

## 共通検査と再現条件

| 実行した検査 | 結果 |
| --- | --- |
| 型検査、警告上限0のlint、ビルド | すべて成功 |
| 単体、Storybook、E2E | 単体6,200件と別設定で13件。Storybook 392件。E2E 140件と画像保存の専用環境で2件 |
| DBと権限 | 空DB、第一段階302本から74本追加、途中の339本から37本追加の各経路で3,965件合格。各79件のセキュリティ検査を含む。生成した型も一致 |
| 日付、週、年、秒の境界 | 東京、UTC、米国ロサンゼルスのそれぞれで14ファイル・276件合格 |
| [提供記録の同条件比較](audits/record-input-matrix.md) | 第一段階と統合版で各22条件・440件。各版とも初回合格。同一のDB構成にそろえた版間比較720件は参考値。全体で保存1,760件、承認1,600件 |
| 変更の連続取込 | 再計算を待機させて提供記録の初版と50回の訂正を保存。17版ずつ3回受け取り、追加2回の同期はどちらも0件。訂正監査は50件 |

通常の検査手順は[開発ガイド](development.md)と[リポジトリの規約](../AGENTS.md)に従う。E2Eには明示許可済みの専用環境が必要となる。今回の試験では外部連携を停止した。関連する時刻の比較は同一版のOFFを基準にし、スマホはブラウザーの端末エミュレーションを用いた。

A15は隣月の未処理変更を含んだ2回の比較に失敗した。先に当該3件を同期してから対象月の暦を変更し、依存範囲だけを再計算して全量計算と照合した。#805 の初回の時間切れと試行番号の異なる結果は合格数に含めず、[同じ先端での通し再実行](https://github.com/shougayaki-1/care-record/actions/runs/52856109267)を使用した。

## 台帳139条件の確認結果

### T　勤怠と時間計算（54件成立）

| ID | 観測した結果 | 関連する試験 |
| --- | --- | --- |
| T01 | 09〜17時の確認済み実働480分に日超0、休憩不足45分。実働区間不変。 | [単体](../src/utils/laborPremiumV2Comparison.test.ts) |
| T02 | 09〜19時の区間を維持し日超120分、休憩不足60分。17〜19時の区間は旧証跡と照合。 | [単体](../src/utils/laborPremiumV2Comparison.test.ts) |
| T03 | 2事業所に分割、1事業所で明示休憩、同じ勤務を5区間＋休憩で保存。承認4件の対象・版を照合後、各正順・逆順の6通りで実働36,000秒、日超18〜20時の7,200秒、追加週超過0。休憩の登録は明示分だけ。 | [単体](../src/utils/laborPremiumV2Comparison.test.ts)・[画面](../tests/attendance-multi-office.spec.ts) |
| T04 | 2事業所に分割、1事業所で明示休憩、同じ勤務を5区間＋休憩で保存。承認4件の対象・版を照合後、各正順・逆順の6通りで実働36,000秒、日超18〜20時の7,200秒、追加週超過0。休憩の登録は明示分だけ。 | [画面](../tests/attendance-multi-office.spec.ts)・[手順](../scripts/testing/attendance-v2-multi-office.psql) |
| T05 | 2事業所に分割、1事業所で明示休憩、同じ勤務を5区間＋休憩で保存。承認4件の対象・版を照合後、各正順・逆順の6通りで実働36,000秒、日超18〜20時の7,200秒、追加週超過0。休憩の登録は明示分だけ。 | [画面](../tests/attendance-multi-office.spec.ts)・[手順](../scripts/testing/attendance-v2-multi-office.psql) |
| T06 | 別出典の08〜13時と11〜16時を管理者向けの匿名比較で処理。重複警告120分、実働480分、日超0。自動配賦なし。 | [単体](../src/features/attendance-v2/comparison-service/readManagerComparisonPage.test.ts) |
| T07 | 同じ09〜14時の2出典を識別し、5時間の重複警告と実働300分。原本を変更しない読取。 | [単体](../src/features/attendance-v2/comparison-service/readManagerComparisonPage.test.ts) |
| T08 | 確認済み休憩12〜13時の控除は1回。実働28,800秒、日超0秒で、5月2日の本人申告、承認、締め版1100が一致。基本時給1,600円の例で12,800円。 | [単体](../src/features/attendance-v2/ordinary-calculation/calculateOrdinaryCandidate.test.ts) |
| T09 | 12時15分からの業務15分を休憩から除き、実働495分・日超15分。中断警告と休憩不足15分。 | [単体](../src/features/attendance-v2/comparison-service/readManagerComparisonPage.test.ts) |
| T10 | 同日の9時開始・8時終了は終了が開始より早いため、入力の不整合として受け付けず、計算結果を返さなかった。 | [単体](../src/utils/laborPremiumDutyBoundaryComparison.test.ts) |
| T11 | 日超30秒と休憩不足60分を同じ読取で確認。秒を切り捨てず原区間を維持。 | [単体](../src/features/attendance-v2/comparison-service/readManagerComparisonPage.test.ts) |
| T12 | 同名のTEST-001と002を識別し、各360分、日超0を本人別に再検算。 | [DB](../supabase/tests/attendance_v2_canonical_identity.test.sql) |
| T13 | 実働40時間ちょうど。日・週の超過、交差、和集合、追加の週超過、時間外候補はすべて0秒。 | [単体](../src/utils/laborPremiumV2Comparison.test.ts) |
| T14 | 40時間到達後の土曜9〜11時が週単独・追加分・時間外候補の各120分。日超と交差は0分。 | [単体](../src/utils/laborPremiumV2Comparison.test.ts) |
| T15 | 日超は月曜18〜20時。週単独は金曜16〜18時と土曜9〜11時。重複を除く前の参考和集合360分に対し、給与向け候補は月曜と土曜の計240分。 | [単体](../src/utils/laborPremiumV2Comparison.test.ts) |
| T16 | 週単独は土曜16〜20時。日超と重なる18〜20時を2回加えず、追加週分は16〜18時。参考和集合と候補は各240分。 | [単体](../src/utils/laborPremiumV2Comparison.test.ts) |
| T17 | 週38時間。月曜18〜20時に日超120分を残し、週単独・追加週分は0分。時間外候補120分。 | [単体](../src/utils/laborPremiumV2Comparison.test.ts) |
| T18 | 土曜の実働10時間の初めの8時間が追加週分、残り2時間が日超。週単独600分、交差120分、候補計600分。 | [単体](../src/utils/laborPremiumV2Comparison.test.ts) |
| T19 | 日曜起算。23時から翌3時の勤務は同じ週に属し、週の上限を120分超過。深夜は240分。東京・UTC・米国ロサンゼルスで一致。 | [単体](../src/utils/laborPremiumDutyBoundaryComparison.test.ts) |
| T20 | T19の勤務と、13日20〜23時・14日1〜4時に分けた別勤務を3地域で照合。別勤務の週超過は日曜起算120分、月曜起算0分。各地域の結果が一致した。 | [単体](../src/utils/laborPremiumDutyBoundaryComparison.test.ts) |
| T21 | 実働600分、翌05〜07時に日超120分、深夜360分。 | [単体](../src/utils/laborPremiumDutyBoundaryComparison.test.ts) |
| T22 | 12月31日と1月1日の各6時間を同じ週で通算。週10時間を超えるのは1月1日13〜15時の120分。 | [単体](../src/utils/laborPremiumDutyBoundaryComparison.test.ts)・[DB](../supabase/tests/attendance_v2_adjacent_week_verification.test.sql) |
| T23 | 年末からの通算で週10時間を超えるのは翌月だけ。12月に計上する週超過は0分。 | [単体](../src/utils/laborPremiumDutyBoundaryComparison.test.ts)・[DB](../supabase/tests/attendance_v2_adjacent_week_verification.test.sql) |
| T24 | 12月31日を含めて計算し、1月1日の週超過120分だけを1月に計上。前月の表示は0分。 | [単体](../src/utils/laborPremiumDutyBoundaryComparison.test.ts)・[DB](../supabase/tests/attendance_v2_adjacent_week_verification.test.sql) |
| T25 | 19日と20日の各6時間を日曜起算の別々の週に分けた。各週とも10時間以内で、週単独の超過も日超過を除く追加分も0分。3地域で一致。 | [単体](../src/utils/laborPremiumDutyBoundaryComparison.test.ts) |
| T26 | T21の同じ勤務IDを0時で分割。全出力が分割前と一致。 | [単体](../src/utils/laborPremiumDutyBoundaryComparison.test.ts) |
| T27 | 所定6時間に対する実働8時間で、所定外120分と日超過0分を区別した。DB試験は attendance_v2_multirate_candidate.test.sql 68行目。休憩不足の警告はT01で照合。 | [単体](../src/features/attendance-v2/schedule/finalizedScheduleLedger.test.ts)・[DB](../supabase/tests/attendance_v2_multirate_candidate.test.sql) |
| T28 | 0時からの休憩を除外し実働480分、深夜360分、日超0分。 | [単体](../src/utils/laborPremiumDutyBoundaryComparison.test.ts) |
| T29 | 13時から24時の勤務で17時から1時間休憩。実働600分、日超過120分、深夜120分。重なる22〜24時の7,200秒を別々の割増対象とし、合成の候補額17,600円を確認。 | [単体](../src/features/attendance-v2/ordinary-calculation/calculateOrdinaryCandidate.test.ts)・[DB](../supabase/tests/attendance_v2_multirate_candidate.test.sql) |
| T30 | 法定休日の実働9時間は休日32,400秒に分類し日超0を確認。通常勤務とは別計上。 | [単体](../src/features/attendance-v2/ordinary-calculation/calculateOrdinaryCandidate.test.ts)・[DB](../supabase/tests/attendance_v2_multirate_candidate.test.sql) |
| T31 | 法定休日の20時から24時で休日労働240分、うち深夜120分。日超過は0分。深夜との重複を含む合成の候補額9,440円を確認。 | [単体](../src/features/attendance-v2/ordinary-calculation/calculateOrdinaryCandidate.test.ts)・[DB](../supabase/tests/attendance_v2_multirate_candidate.test.sql) |
| T32 | 実働48時間を法定休日8時間とそれ以外の40時間に分け、週の追加超過0分を確認。 | [単体](../src/features/attendance-v2/ordinary-calculation/calculateOrdinaryCandidate.test.ts)・[DB](../supabase/tests/attendance_v2_multirate_candidate.test.sql) |
| T33 | 所定休日を含めると週の追加超過は480分。対象日の休憩不足45分と、法定休日の労働0分を確認。 | [DB](../supabase/tests/attendance_v2_multirate_candidate.test.sql)・[単体](../src/features/attendance-v2/ordinary-calculation/calculateOrdinaryCandidate.test.ts) |
| T34 | 提出前と審査側で休憩不足60分を表示し09〜19時を保持。管理者比較で日超120分。 | [単体](../src/features/attendance-v2/comparison-service/readManagerComparisonPage.test.ts) |
| T35 | 事前に10時間と指定した月曜は所定内。日超、追加週分、期間超の全区間が空。 | [単体](../src/utils/laborPremiumDesignatedWeek.test.ts) |
| T36 | 指定済み10時間を超える20〜21時の1時間だけを日超に分類。追加週分と期間超には再計上しない。 | [単体](../src/utils/laborPremiumDesignatedWeek.test.ts) |
| T37 | 所定6時間に対する実働8時間の差は所定外2時間。日超0を確認。 | [単体](../src/utils/laborPremiumDesignatedWeek.test.ts) |
| T38 | 指定週44・36・40・40時間の合計は160時間。追加週分0で、元の週40時間の設定を維持。 | [単体](../src/utils/laborPremiumDesignatedWeek.test.ts) |
| T39 | 6日の11〜13時だけが追加週分120分。実働162時間のうち日超と期間超は0分。 | [単体](../src/utils/laborPremiumDesignatedWeek.test.ts) |
| T40 | 26日の16〜18時だけが期間超120分。実働162時間、最後の週は40時間で日超と追加週分は0分。 | [単体](../src/utils/laborPremiumDesignatedWeek.test.ts) |
| T41 | 同じ162時間でも22日の18〜20時を日超として扱い、残り160時間に対する追加週分・期間超は0分。 | [単体](../src/utils/laborPremiumDesignatedWeek.test.ts) |
| T42 | 事前の勤務表がないケースで算定値なし。通常制へのフォールバックも拒否。 | [単体](../src/utils/laborPremiumDesignatedWeek.test.ts) |
| T43 | 31日間・実働138時間の比較で上限1,240/7時間を分数で保持。別例では6秒の勤務に対し上限31/7秒、超過11/7秒、境界は4と3/7秒のまま。比較結果を正式な勤務規程に採用しない。 | [単体](../src/utils/laborPremiumVariablePeriodComparison.test.ts) |
| T44 | 7月1日の本人申告は10時間・日超120分の暫定値を保持。自動承認されず、未確認1日で月合計なし。再認証後も締めを拒否。期限前の通知はR09で再確認。 | [DB](../supabase/tests/attendance_v2_duty_orders.test.sql) |
| T45 | 7月1日の申告は独立した承認後も日超120分。再送で追加保存されず、締め後も7,200秒を一度だけ計上。T52で並行再送を追加確認。 | [DB](../supabase/tests/attendance_v2_duty_orders.test.sql) |
| T46 | 7月は20時から19時に短縮。旧10時間・日超120分、新9時間・日超60分を保持。9月は取下げと差戻しを経て19時版を別担当が再承認し、32,400秒で再締め。2日同時の増減訂正も検証。 | [DB](../supabase/tests/attendance_v2_duty_orders.test.sql) |
| T47 | 同じ対象日の予定2件、承認済み実績5区間と明示休憩を保存して再読。予定36,000秒、実績36,000秒、残予定0。月合計36,000秒。 | [画面](../tests/attendance-multi-office.spec.ts)・[手順](../scripts/testing/attendance-v2-multi-office.psql) |
| T48 | 9月の合成勤務でWeb、読取API（RPC）、検証用CSV第2版174バイトの確定明細ID、締め版439、時間外7,200秒が一致。別の締めでも保存版からCSVを再現。 | [単体](../src/utils/attendanceV2FormalOutput.test.ts) |
| T49 | 第一段階の合成T03でOFF・比較ON・停止の既存出力を再検算し、従来の集計ActionのJSON 1,837バイト、職員別CSV 247バイト・利用者別CSV 172バイトの各基準と一致。時間外の従来の複合表示240分と日別参考120分を区別。最終版でも合成入力で両CSVと集計応答の互換試験に合格。 | [単体](../src/app/actions/statistics.test.ts) |
| T50 | 7月を締めた後、8月6日からの週起算変更を別担当が承認。7月の応答は全項目が一致し、日超120分を維持。A15・N19で依存する期間だけの再計算を追加確認。 | [DB](../supabase/tests/attendance_v2_duty_orders.test.sql) |
| T51 | T03本人10時間・日2時間の直接読取りを確認。他組織のWebとREST、API・CSV・キャッシュは存在しないIDと同じ応答。DenoのMCP 5用途×3件でも同一の非開示。 | [画面](../tests/attendance-connector.spec.ts)・[DB](../supabase/tests/attendance_v2_mcp_review.test.sql) |
| T52 | T03の確定版123。2人が同時に全区間を再計算。別接続4本で再取得と完了再送を競合。実働4区間と日超18〜20時を照合し、再送2件を拒否。締め1・キュー8・検証イベント5・監査6のまま。 | [単体](../src/utils/laborPremiumV2Comparison.test.ts)・[DB](../supabase/tests/attendance_v2_recalculation_queue.test.sql) |
| T53 | 12/31・1/1の09–15時をV1予定と本人提出・別人承認済み実績で確認。週10時間の比較では12月0秒、1月13–15時の7,200秒が一致。12/31の専用DBからの取得が時間切れとなり、実績のみ保留、12/28の「勤務なし」申告の撤回で正式算定も保留。解放後は1月21,600秒に復元。 | [DB](../supabase/tests/attendance_v2_adjacent_week_verification.test.sql) |
| T54 | 時間外60時間の後、17〜19時の7,200秒だけを50%枠へ。通常枠は60時間を維持し、候補額は265,600円。 | [単体](../src/features/attendance-v2/ordinary-calculation/calculateOrdinaryCandidate.test.ts)・[DB](../supabase/tests/attendance_v2_multirate_candidate.test.sql) |

### X　業務間の連携（12件成立）

| ID | 観測した結果 | 関連する試験 |
| --- | --- | --- |
| X01 | V1で保存後に別担当が承認した提供90分、承認済み請求対象60分、残枠60分、確認済み負担30分、記録15分を区別し、本人の実働は105分。負担理由の未確認時は保留。備考のみの再承認で維持し、時間の改版で旧比較が直ちに消える。 | [画面](../tests/workflow-290.spec.ts)・[DB](../supabase/tests/attendance_v2_visit_comparison_origin.test.sql) |
| X02 | 承認済みの提供60分を維持。記録作成は15分加算して75分、サービス延長・誤記は訂正案、理由確認中は別の照会に各1回登録。後二者は再読しても加算せず、本人の別の提供記録を送信可能。 | [画面](../tests/workflow-290.spec.ts)・[DB](../supabase/tests/attendance_v2_visit_comparison_origin.test.sql) |
| X03 | 法人、事業所、グループ、職員の単価を順に上書きし、明示的な解除後は上の階層を継承。別契約との混在は未解決。N07で保存した9項目の出所を確認。MCPでの改定提案と競合はX04で確認。 | [画面](../tests/attendance-rate-review.spec.ts)・[DB](../supabase/tests/attendance_v2_scoped_setting_versions.test.sql) |
| X04 | MCPで規程番号・現行1200円・候補1300円・8時間10400円を表示。金額欠落時は質問して試算を中止。いずれも正式版書込0。別管理者の1250円適用後、旧案拒否と再提示。 | [画面](../tests/attendance-rate-review.spec.ts)・[DB](../supabase/tests/attendance_v2_scoped_setting_versions.test.sql) |
| X05 | DenoのMCP呼出しとPostgreSQLで、初期・別人・異組織・停止後の拒否と、本人許可時の開示、監査6件。Web停止もPC・スマホで確認。 | [画面](../tests/attendance-connector.spec.ts)・[DB](../supabase/tests/attendance_v2_mcp_review.test.sql) |
| X06 | 通常・直行直帰・支給枠不足のPCとスマホ相当で、OFF・比較ON・停止を各20件。全360件の保存・読戻し・承認が一致。必須5項目、自動入力5回、3操作、確認1回で増加なし。自動入力p95は54〜71ms、保存p95は112〜171ms、同じ版のOFFとの差は−6〜＋39ms。18条件すべて初回合格。下書きも別に4条件80件が合格。比較ONの両端末で中断からの再送を照合。 | [検査](../scripts/ci/record-input-matrix.test.mjs) |
| X07 | 旧予定版と給与契約選択を保持。8時間の勤務予定と給与ソースに結び、残5→4日・実労働0秒・支給対象28,800秒。再送、取消の相殺3件、再申請。 | [画面](../tests/attendance-leave-effect.spec.ts)・[手順](../scripts/testing/verify-299.psql) |
| X08 | 実績7時間と重ならない予定2時間の計9時間で、10時間目標の90%通知は1件。実績11時間の受付・保持とシフト確定を分離。本人の目標を保存し、前版の上書きを拒否。上限を11時間から20時間に変えると確定可否が切り替わる。 | [単体](../src/features/attendance-v2/work-gap/workLimits.test.ts)・[画面](../tests/attendance-work-limit.spec.ts) |
| X09 | 専用ローカルで09時の圏外打刻を暗号化し、ブラウザを終了・再起動。10時の同時送信を専用DBに2回。PC・モバイルの両方で原本1、監査1、応答の受付時刻一致、座標なし。個人情報や本番の端末保存を含めない。 | [画面](../tests/attendance-punch.spec.ts)・[手順](../scripts/testing/verify-297.psql) |
| X10 | 基本220,000円、資格10,000円、訪問85件×200円、時間外18,750円、夜勤4回×8,000円、交通8,400円で306,150円。6項目の出典と適用版を照合。本人向け給与停止で金額・根拠・一覧を非表示。独立した時給見込みは126,400円＋85,600円＋18,000円で230,000円。 | [DB](../supabase/tests/attendance_v2_multirate_candidate.test.sql)・[画面](../tests/workflow-301.spec.ts) |
| X11 | 最大値グループは100円と200円から200円だけを選択し、別の300円を併給して500円。必要額への不足500円も別に検出。 | [単体](../src/features/attendance-v2/premium-overlap/classifyPremiumOverlap.test.ts)・[DB](../supabase/tests/attendance_v2_payroll_item_master.test.sql) |
| X12 | 設定反映0件は成功扱いせず、権限なしの2人には解除票を渡さず、2日とも承認するまで解除保留。再締め1件、検証用差額+2,000円は同時再送でも1回、2人の再計算・同版再送で二重発行なし。 | [DB](../supabase/tests/attendance_v2_multi_day_reseal.test.sql)・[単体](../src/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidate.test.ts) |

### R　追加の回帰（10件成立）

| ID | 観測した結果 | 関連する試験 |
| --- | --- | --- |
| R01 | 東京・UTC・米国ロサンゼルスの3環境で、12月14日22〜23時の60分は全て深夜。22時と翌5時の前後15秒ずつの勤務では、22時からの15秒と5時までの15秒だけを計上。区間も全て一致。 | [単体](../src/utils/laborPremiumJstBoundaries.test.ts) |
| R02 | 勤務IDを分離。日超0、実働180・420分と深夜120・240分。 | [単体](../src/utils/laborPremiumDutyBoundaryComparison.test.ts) |
| R03 | 12月を含めて計算した年越しの1週間で、予定・実績の追加分はどちらも1月2日の9〜11時だけ。12月の表示は空。別の年越しの保存版はT53で確認。 | [単体](../src/utils/laborPremiumDutyBoundaryComparison.test.ts) |
| R04 | 同名・IDなしの既存テストに、6/5の同一V1記録・異なる担当IDを追加。両人の#391承認と月次投影は各21,600秒。#301の時給1,600円の合成算定で各1行9,600円。対応IDなしと担当2重リンクはDB制約、算定資料重複、本人根拠なし、他人の根拠は算定照合で拒否。 | [DB](../supabase/tests/attendance_v2_canonical_identity.test.sql) |
| R05 | 同じ日の承認済み提供記録5時間だけでは参考日超0・不完全。承認済み内勤5時間を加え、実績10時間、日超過7,200秒。異なる出典と版を照合。 | [画面](../tests/attendance-multi-office.spec.ts)・[手順](../scripts/testing/attendance-v2-multi-office.psql) |
| R06 | 23〜翌2時の実働は午前0時で休日属性だけを切替。休日60分、通常日120分、深夜180分、休日と深夜の重複60分。 | [単体](../src/features/attendance-v2/comparison-service/compareAttendanceWindow.test.ts)・[DB](../supabase/tests/attendance_v2_personal_holiday_calendar.test.sql) |
| R07 | 既存の休日労働8時間は累積に含めず、17〜17時半を通常時間外、17時半〜19時の5,400秒を50%枠に分類。候補額281,680円。 | [単体](../src/features/attendance-v2/ordinary-calculation/calculateOrdinaryCandidate.test.ts)・[DB](../supabase/tests/attendance_v2_multirate_candidate.test.sql) |
| R08 | 時間外80時間と休日20時間の合計100時間では単月の基準超過を表示。2か月合計160時間は平均の基準内、1分加えると超過。2〜6か月の各計算で秒単位の比較を行い、期間が足りない場合は判断を保留した。 | [単体](../src/features/attendance-v2/work-gap/workLimits.test.ts)・[画面](../tests/attendance-work-limit.spec.ts) |
| R09 | 合成の勤務予定9〜12時・13〜18時を9〜18時に訂正申請。暫定32,400秒、日超3,600秒、休憩0秒、旧28,800秒と確定保留。本人提出・一覧で不足警告。担当者1→代替1、他者非開示、2回の照合で重複なし。既読だけでは解消せず本人取下げで解消。 | [DB](../supabase/tests/attendance_v2_review_deadlines.test.sql) |
| R10 | 2事業所に分割、1事業所で明示休憩、同じ勤務を5区間＋休憩で保存。承認4件の対象・版を照合後、各正順・逆順の6通りで実働36,000秒、日超18〜20時の7,200秒、追加週超過0。休憩の登録は明示分だけ。 | [画面](../tests/attendance-multi-office.spec.ts)・[手順](../scripts/testing/attendance-v2-multi-office.psql) |

### A　権限・履歴・運用（40件成立）

| ID | 観測した結果 | 関連する試験 |
| --- | --- | --- |
| A01 | 6月6日の実績6時間で、申請・本人の事前例外に基づく一次署名・別担当の確定を順に保存。承認前、一次だけ、全段階の完了を日次で区別。一括とジョブは独立決裁を代行できず、再送しても各1件。 | [DB](../supabase/tests/attendance_v2_duty_orders.test.sql) |
| A02 | 7月の最初の締め前に本人が未承認と承認後の両方を読み戻し、確認済み10時間・日超120分を確認。R09で新たな訂正の審査中も旧版を保持。 | [DB](../supabase/tests/attendance_v2_duty_orders.test.sql) |
| A03 | 2事業所に4時間・5時間を保存し、各承認元・所属・雇用・規程の版を照合。合計9時間（32,400秒）、8時間との比較で日超1時間。順序を逆にしても一致し、異なる出典の組合せも照合。 | [画面](../tests/attendance-multi-office.spec.ts)・[手順](../scripts/testing/attendance-v2-multi-office.psql) |
| A04 | 年越しの権限付き算定でDB読取失敗を再現し、閲覧許可のある担当者には期間と取得失敗のみ、確定用応答なし。無権限には理由も出さない。再取得で元の算定に復帰。競合、欠損、変更中は#283・#284の73件・81件と締め版10で区別。 | [DB](../supabase/tests/attendance_v2_adjacent_week_verification.test.sql) |
| A05 | 委任外の対象・期間・事業所・操作を拒否し付与件数は不変。 | [画面](../tests/attendance-authority.spec.ts)・[DB](../supabase/tests/attendance_v2_privilege_bootstrap_onboarding.test.sql) |
| A06 | 自己付与を拒否。正当な付与先の付与数と監査件数を照合。 | [画面](../tests/attendance-authority.spec.ts)・[DB](../supabase/tests/attendance_v2_privilege_bootstrap_onboarding.test.sql) |
| A07 | 計算・閲覧の権限を分離。Web・API・MCP・キャッシュ・CSVで確認済み75,600秒のみ。ジョブの準備では明細・合計を開示しない。 | [画面](../tests/attendance-connector.spec.ts)・[DB](../supabase/tests/attendance_v2_mcp_review.test.sql) |
| A08 | 少人数と重なる集団は計算前に保留。反復照会は利用者・経路にまたがるDB内の照合で拒否・監査。 | [画面](../tests/attendance-group-total.spec.ts)・[DB](../supabase/tests/attendance_v2_group_totals.test.sql) |
| A09 | 独立した責任者が再認証して本人用の権限と例外を別々に1日分指定。理由・対象・期間を保持。本人には付与票なし。日/月の一括確定を止め、本人が追加署名した後に別人が1件だけ確定。後付、他アカウント、OAuth、自己付与および撤回後の拒否を監査と照合。 | [DB](../supabase/tests/attendance_v2_duty_orders.test.sql)・[画面](../tests/attendance-authority.spec.ts) |
| A10 | 検証用CSVの取得と権限取消を別接続で競合。取消中は文書なし・監査不変、取得先行は取得と監査+1後に取消が進行。別の独立決裁で暦確認を待機させて取消を確定。並行再認証成功後も新旧とも確定を拒否、失効監査1・成功0。 | [画面](../tests/attendance-group-total.spec.ts)・[DB](../supabase/tests/attendance_v2_group_totals.test.sql) |
| A11 | 本人の紐付けを訂正した後、旧アカウントには業務情報を返さず、新しいアカウントには別の版を返した。本人識別のSQL試験170〜173行目。 | [DB](../supabase/tests/attendance_v2_canonical_identity.test.sql) |
| A12 | 兼務先の片方を退職した後、終了した使用者の業務権限だけを停止。他方での本人確認は維持した。本人識別のSQL試験281〜283行目。 | [DB](../supabase/tests/attendance_v2_canonical_identity.test.sql) |
| A13 | 退職後の未公開明細は返さないことを本人識別のSQL試験220行目で確認。公開済みの本人明細で、90日目の終了直前と翌日の日本時間午前0時を区別した。 | [DB](../supabase/tests/attendance_v2_canonical_identity.test.sql)・[画面](../tests/attendance-former.spec.ts) |
| A14 | 入力・規則・承認済み暦・金額根拠・精度・テンプレート・確定番号を保存済みスナップショットから再読。DBと計算関数の全項目を突合し、初回検証CSV 174バイトと照合値が完全一致。 | [DB](../supabase/tests/attendance_v2_recalculation_queue.test.sql)・[単体](../src/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidate.test.ts) |
| A15 | 勤務規則の週起算日を0→1→0に変更。影響は本人の日・週・割増月・給与期間のみ。給与契約の改版で給与だけ、雇用・配属の改版で時間と給与を再計算対象にした。隣月の未処理分を先に同期し、5月1〜3日の暦改版を再検査。月締め19時間・37,240円で全量計算と一致。承認、別人、隣月は不変。途中で不一致のあった2回を除外。 | [DB](../supabase/tests/attendance_v2_recalculation_queue.test.sql)・[単体](../src/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidate.test.ts) |
| A16 | 5月の締め版134で算定元だけ、項目マスターだけを各々撤回。再取得はどちらも文書を返さず保留、二重撤回も拒否。発行1件、検証用の差額CSVの5イベント、旧額と監査は不変。 | [単体](../src/utils/attendanceV2FormalOutput.test.ts)・[DB](../supabase/tests/attendance_v2_multi_day_reseal.test.sql) |
| A17 | 8時間半の打刻原本と旧承認を残し、9時間と7時間の増減を暫定反映。別例で10時間・日超120分と暫定9時間・日超60分を照合。手入力の10時間から4時間への申請で、取下げ・差戻し・再承認の各状態と旧承認値を本人画面用の再読込で確認。 | [DB](../supabase/tests/attendance_v2_duty_orders.test.sql)・[画面](../tests/attendance-punch.spec.ts) |
| A18 | 本人と審査担当が別々にログイン。8時間と10時間の承認後は18時間・100%。2日目を4時間に短縮する訂正中は承認8時間＋未承認4時間で66%。取下げ後は18時間・100%、差戻し中は未解決1日で率なし、再承認後と再読込後は12時間・100%。元の10時間を二重計上せず、未承認時間は常に0以上。別にPCで4→6時間、スマホ相当で6→4時間の訂正を画面から提出。取下げ・差戻し・再提出・承認後を各8時点で照合。全20操作の前後の版と監査20件の操作者が一致。 | [単体](../src/app/app/attendance-v2/me/actuals/SelfVerifiedActualsView.test.tsx)・[DB](../supabase/tests/attendance_v2_duty_orders.test.sql) |
| A19 | 別々の5時間ずつを承認して再読。重なる2時間を除く28,800秒でDBとアプリが一致。両方の原本18,000秒ずつと版を保持。 | [画面](../tests/attendance-multi-office.spec.ts)・[手順](../scripts/testing/attendance-v2-multi-office.psql) |
| A20 | 2事業所にまたがる重複7,200秒の自動配賦を拒否。別々の区間、重複区間のどちらでも欠損・重複読込・配属不一致の計6件は非開示。 | [画面](../tests/attendance-multi-office.spec.ts)・[手順](../scripts/testing/attendance-v2-multi-office.psql) |
| A21 | 時間権限のない1人を一覧から除外し、権限外と架空IDへの応答を照合。本人と審査側の画面、API、MCPで照合し、別テナントに存在の有無を返さない。 | [DB](../supabase/tests/attendance_v2_canonical_identity.test.sql)・[画面](../tests/attendance-connector.spec.ts) |
| A22 | 事業所の指定根拠と独立した確認に基づく責任者の初回登録を照合。2回目の初回登録による責任者の上書きを拒否。対象は合成事業所。 | [画面](../tests/attendance-authority.spec.ts)・[DB](../supabase/tests/attendance_v2_privilege_bootstrap_onboarding.test.sql) |
| A23 | 初回資料失効後に責任者のV1職員アーカイブと署名者・雇用契約・配属等4版の保護された退職受付を実行。勤怠承認・給与取得が許可→拒否。独立確認・登録・署名者の個別再認証を本来のServer Actionsで通し、本人・後任・所有者等による代決や再送を拒否。後任に給与閲覧なし。V1復元後も旧付与停止、検証履歴5件保持。DBの56件と退職・回復・復元の各処理で確認。 | [画面](../tests/attendance-authority.spec.ts)・[DB](../supabase/tests/attendance_v2_privilege_bootstrap_onboarding.test.sql) |
| A24 | 同じ担当者の事業所Aでの承認とBでの閲覧は許可し、Bでの承認はどちらの付与でも拒否。Web・APIで許可4回、拒否4回。DB側も別付与の範囲を結合しない。 | [画面](../tests/attendance-authority.spec.ts)・[DB](../supabase/tests/attendance_v2_privilege_bootstrap_onboarding.test.sql) |
| A25 | 委任を失効させると新規付与は不可。既存の利用権限は雇用主が同じ範囲を再確認するまで停止。付与先・再確認者のどちらの再送でも権限は増えない。 | [画面](../tests/attendance-authority.spec.ts)・[DB](../supabase/tests/attendance_v2_privilege_bootstrap_onboarding.test.sql) |
| A26 | 再委任と委任元への間接付与を拒否。付与操作が許可された責任者に、業務の利用権限は自動追加されない。 | [画面](../tests/attendance-authority.spec.ts)・[DB](../supabase/tests/attendance_v2_privilege_bootstrap_onboarding.test.sql) |
| A27 | 1名差替・再照会、別担当のWebとMCPの同時実行を同じ所属の履歴で拒否。別セッション間のロック待ちも観測。 | [画面](../tests/attendance-group-total.spec.ts)・[DB](../supabase/tests/attendance_v2_group_totals.test.sql) |
| A28 | 職員の2アカウント、第三者、再紐付け、MCP文脈で署名と確定を拒否。事前の本人例外後も独立確認が必要。6/6の6時間で署名前0・署名だけ1/0・別人の確定後1/1。日次画面から署名後の別人承認を読戻し再送不変。 | [DB](../supabase/tests/attendance_v2_canonical_identity.test.sql)・[画面](../tests/attendance-authority.spec.ts) |
| A29 | 本人分と二人決裁は日次・月次の一括操作とジョブを保留。事前指示6時間と申告5時間は自動適用せず独立審査。6時間一致の別申告で書込を中断、申告のみ残り決裁・監査0。2回の定期照合後も決裁・監査各1件。 | [DB](../supabase/tests/attendance_v2_duty_orders.test.sql)・[画面](../tests/attendance-authority.spec.ts) |
| A30 | 2接続でロック待ちを確認。4台帳で失効・訪問改版と決裁を各2順序、計16件。変更先行時に決裁0件、決裁先行時は1履歴を維持して旧公開を停止。監査件数と一致。 | [画面](../tests/attendance-group-total.spec.ts)・[DB](../supabase/tests/attendance_v2_group_totals.test.sql) |
| A31 | CSV取得の直前に権限・元資料・支給項目をそれぞれ撤回すると再取得で文書を返さない。取得が先に完了した場合の監査と既存発行の履歴を維持。 | [DB](../supabase/tests/attendance_v2_multi_day_reseal.test.sql)・[画面](../tests/attendance-group-total.spec.ts) |
| A32 | 同じ本人が別テナントを作成して権限・職員・実績・集計を照合。切替中は元テナントの実働を返さず、元へ戻すと同一結果。 | [DB](../supabase/tests/attendance_v2_canonical_identity.test.sql)・[画面](../tests/attendance-connector.spec.ts) |
| A33 | 有効期間の開始が登録より前でも適用日で照合し、終了日は対象外。配属の登録日時と承認日時を別々に保持。承認時刻と、その1マイクロ秒前で照合結果が切り替わる。 | [DB](../supabase/tests/attendance_v2_canonical_identity.test.sql) |
| A34 | 年越しの再締め15。1月1日の6時間予定を同じシフトで7時間に改訂し独立承認（版2→36）。締め時と金額審査時の35日分の予定の版から再構成したハッシュのみ一致、現行置換は不一致。暦35日の根拠・法定休日5日・所定休日10日・規則版1の9項目・丸め根拠を再現。封印値で再計算し実働36,000秒、日超過7,200秒、17,112円、検証CSV173バイトが一致。 | [DB](../supabase/tests/attendance_v2_scoped_setting_versions.test.sql) |
| A35 | 誤紐付けの対象期間に合成台帳の承認・発行・取得など154件を抽出。アクセス再点検60、再承認依頼85、開示停止9を独立責任者が一度決裁し監査1件。権限外5名、変造した証跡、再送を拒否。元の操作者と検証5段階を保持し、旧出力を再開示できないことを確認。再ログイン後も、2か月・3日分の本人照会の受付と表示が停止した状態であることを原本と照合。 | [DB](../supabase/tests/attendance_v2_canonical_identity.test.sql)・[単体](../src/app/app/attendance-v2/admin/identity/impact/impactWeb.test.ts) |
| A36 | 発行済み8時間×1,600円。閲覧失効後の開示依頼、独立の訂正受付、明示延長、再遮断。本人受取をPC・スマホで確認。 | [画面](../tests/attendance-former.spec.ts)・[DB](../supabase/tests/attendance_v2_former_desk.test.sql) |
| A37 | #455 再締め済みの本人照会で確定を維持し、変更・待機・実行・失敗・保留を追跡。#301 独立照合した支給状態と公開を分離。本人向け明細はPC・スマホ相当で12件、進捗表示の6件も合格。 | [DB](../supabase/tests/attendance_v2_recalculation_queue.test.sql)・[単体](../src/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidate.test.ts) |
| A38 | 保護経路で同一契約の時給版1,600→1,700円を記録。二案目は旧版競合で拒否。変更受領2件は給与のみ、2回の定期照合で時間候補・承認・締め134・旧発行等5件・別人・隣月は不変。給与だけ再計算待ち。19時間+日超3時間の再検算はDB・TypeScript・独立式で34,575円（+1,975円）、経費500円は別。合成取引をロールバック。 | [DB](../supabase/tests/attendance_v2_recalculation_queue.test.sql)・[単体](../src/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidate.test.ts) |
| A39 | V1保存1→4で旧担当の承認6時間を保全して暫定0、新担当が6時間を再確認。担当2人の職員・事業所・日次を再計算受領表へ各1回登録。承認中の削除拒否、差戻し後の論理取消7で新担当のみ再通知し、履歴2件と再読0件を確認。 | [DB](../supabase/tests/attendance_v2_recalculation_queue.test.sql)・[単体](../src/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidate.test.ts) |
| A40 | 第一段階の852371de（SQL302件）と最終版（376件）の各18条件、下書き各4条件を検証。両版とも全条件が初回合格。別に同じ376件のDB構成で両版を交互に測定し、全18組720件を承認。保存p95の版間差は全体−24〜＋12ms、OFFの6組は−24〜＋9ms。版間差は参考値。計1,600件の承認分で提出時のV2追加処理0。再計算の待機中も50回の連続訂正を保存。 | [検査](../scripts/ci/record-input-matrix.test.mjs) |

### N　正式算定の接続（23件成立）

| ID | 観測した結果 | 関連する試験 |
| --- | --- | --- |
| N01 | 同一事業所・6月7〜30日で別々の規則3・4を適用。7日は職員Aが平日・Bが法定休日、11日は逆。Aの24日分の暦を3→5へ改版後もBは4で全日同一。 | [DB](../supabase/tests/attendance_v2_personal_holiday_calendar.test.sql) |
| N02 | 同一の規則・全日入力で仮の提案後に旧版全項目が変化しないことを読取。日抜け、根拠なし、空理由、振替日不足・重複を3組15回拒否。独立確認だけを一度監査し、旧版の確認情報で再提出不可。 | [DB](../supabase/tests/attendance_v2_personal_holiday_calendar.test.sql) |
| N03 | 暦提案者に独立確認の権限も別途決裁。同一アカウント再認証・同一人物の別アカウント・代理・本人等6経路を拒否。正常確認・監査は各1件。書込み後に期限を跨ぐと確定・成功監査は各0件、証明未消費。 | [DB](../supabase/tests/attendance_v2_personal_holiday_calendar.test.sql) |
| N04 | 旧暦3と改版5の計48行を保存。改版前後に日別根拠と登録日・確認日、振替元6/11・振替先6/12と決定時刻、別職員の同一日を読戻し。既存35日と今回24日の一括確定。 | [DB](../supabase/tests/attendance_v2_personal_holiday_calendar.test.sql) |
| N05 | 6月の事前振替に加え5月1日の承認済9時間と5/3の事後代休を対応。欠落・重複・事後の事前振替・同日を拒否。別人確定1件、5月1日の休日労働32,400秒・割増5,040円を維持。 | [DB](../supabase/tests/attendance_v2_personal_holiday_calendar.test.sql) |
| N06 | 2026/12/28から2027/1/31の35日を担当者別に提案・独立確定。週・4週・割増期間・給与月（7・28・31・31日）は休日数1・4・4・5。12/29、12/31、1/29の各欠落で影響のある窓だけが保留となり、再読は元の全結果と一致。 | [DB](../supabase/tests/attendance_v2_personal_holiday_calendar.test.sql) |
| N07 | 年越しの実績6時間の締め版10と、権限を持つ職員が読んだ規則履歴を照合。有効期間2026/12/28〜2027/2/1未満、登録・提案・確認の各時刻、9項目の事業所・組織・グループ・職員の根拠が一致。本人は照会拒否。 | [DB](../supabase/tests/attendance_v2_scoped_setting_versions.test.sql) |
| N08 | 同じ確定版10から規則項目を個別に照合。同順位競合、読取失敗、項目欠損、改版、継承と明示0・falseを区別。独立の8項目は一致し、週上限の例外2項目は同時保留。初回と最終の履歴・確定値が一致。 | [DB](../supabase/tests/attendance_v2_scoped_setting_versions.test.sql) |
| N09 | 同じ事業所の6/5に本人2人が申告。重複・契約順不明の確認を拒否し差戻し。1→2時間→勤務なしを別人確認。申告6件、確認4、差戻し2、旧版リンク4。各保存で対象者の依存日だけ更新。別人・前月・翌日は不変。 | [DB](../supabase/tests/attendance_v2_external_work_declarations.test.sql) |
| N10 | 6月5日の合成勤務は申告前も訂正中も#340の算定結果を保留し、秒数の返却なし。独立確認後のみ1時間→明示的な勤務なしを返す。別の合成事業所の同日訂正で別職員、前月、翌日の依存版が不変。過去の8月4日欠落→再確認も照合。 | [DB](../supabase/tests/attendance_v2_external_work_declarations.test.sql) |
| N11 | 本人・審査者で別の合成組織に存在するテストIDと未登録IDを本人、審査、導線の各RPCへ前後2回照会し返値一致。1時間確認後もlegalAggregation=not-attested。別組織の5用途のMCP照会も拒否。既存の通算候補保留と照合。 | [画面](../tests/attendance-connector.spec.ts)・[DB](../supabase/tests/attendance_v2_mcp_review.test.sql) |
| N12 | 4/30の他社勤務が未解決の間、5月の#413を「算定可」から「他社勤務の確認待ち」へ変更。差戻し・再申告・独立確認後に算定可となり旧算定と一致。DBと直接の時間計算双方で変形、フレックス、不明、欠落を拒否。#283の10件を追加。 | [DB](../supabase/tests/attendance_v2_adjacent_week_verification.test.sql) |
| N13 | 5月の既存19時間（日超3時間）に、8〜12日の毎日14〜24時、13日21:59:59〜23:59:59、法定休日の14日00:00:01〜05:00:01を組み合わせた。実働76時間、日超13時間、追加の週超2時間、休日5時間。深夜61,198秒のうち時間外深夜43,199秒、休日深夜17,999秒。各区間を1秒で分けてもDBと一致。別例の21時〜翌6時は実働9・深夜7・休日6・休日深夜5時間。未確定の跨日配賦は比較に限定。 | [単体](../src/features/attendance-v2/ordinary-calculation/calculateOrdinaryCandidate.test.ts)・[DB](../supabase/tests/attendance_v2_adjacent_week_verification.test.sql) |
| N14 | 5月の署名・独立確認済み7項目を検算。名称だけ・算入根拠なし・同一項目・経済キー・同一行の重複を拒否。撤回で旧出力を拒否し、過去版の更新を拒否（SQLSTATE 55000）。基本時給1,600円、手当1,000円と経費500円を分離。 | [DB](../supabase/tests/attendance_v2_payroll_item_master.test.sql) |
| N15 | 独立決裁済みの9項目と1月の再締め版15で、時間外の必要800.5円、提案640.4円、充当160.1円と不足0を確認。160円では0.1円不足。根拠差替、充当先違い、二重充当と不足はDBの検証額なし、UIも保留。マスター、金額資料とも提案者と確認者が別人と照合。 | [単体](../src/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidate.test.ts)・[DB](../supabase/tests/attendance_v2_payroll_item_master.test.sql) |
| N16 | 合成の年越し再締めで160円と161円から最大161円を選び、300円を併給、経費500円を分離。充当160.1円、同額競合・二重使用・0.1円不足は保留。別の訪問方式で35日、月締め18時間・版80を作成。承認済みの訪問原本2件を各100.25円で独立確定し、算入10,200.5円・除外30円を区別し、総額10,230.5円・費用別途50円がDBと画面処理で一致。権限違い・読取根拠・単価・各原本の撤回で月額を非表示、元版不変。 | [単体](../src/features/attendance-v2/premium-overlap/classifyPremiumOverlap.test.ts)・[DB](../supabase/tests/attendance_v2_payroll_item_master.test.sql) |
| N17 | 深夜2秒を1区間と分割2区間で承認し、順序を逆にしても基礎1,601/1,800円、候補1,601/1,440円を原精度で保持。規程による月末の丸めはN18で照合。 | [DB](../supabase/tests/attendance_v2_payroll_verification.test.sql) |
| N18 | 現行版15の独立確認済みの規程で85,557/5円から月総額を1回だけ17,112円へ。DB・計算・画面・検証CSV 173バイトで一致。経費500円別。途中丸め・丸め版差替・出力前後の再丸めは拒否。算定元・項目マスター・金額資料の撤回で旧取得は全て文書なし。5イベント・6監査・発行1件。 | [DB](../supabase/tests/attendance_v2_payroll_verification.test.sql) |
| N19 | 5月は時給だけで給与を再計算待ちに変更、暦改版で勤怠と給与の両方を再計算待ちに変更。DB・独立計算・全量再計算が時給改版後34,575円、暦改版後37,240円で一致。再走・他職員・隣月・旧締め・承認は不変。 | [DB](../supabase/tests/attendance_v2_recalculation_queue.test.sql)・[単体](../src/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidate.test.ts) |
| N20 | 時給1,600→1,700円で給与候補のみ32,600→34,575円。暦改版時は依存する時間・給与を再計算。2対象が中断から回復し、再送3件を拒否。最終版で時間と給与の再計算を待機させたまま別職員の提供記録を新規保存し50回連続訂正。51版・訂正監査50件・当人の1日だけを確認。17版ずつ3回同期後、再走査2回とも0件。 | [DB](../supabase/tests/attendance_v2_recalculation_queue.test.sql)・[単体](../src/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidate.test.ts) |
| N21 | 本人以外の3人で元の提案・確認・読取。未登録外部、重複、部分重複、異契約を拒否。内部算定から外部への変更2案をWebで並行確認し選択1件・承認監査1件。撤回後に旧版へ戻らず、5月は維持。 | [DB](../supabase/tests/attendance_v2_payroll_contract_source.test.sql) |
| N22 | 外部元の確認から照合へ。1円違いを保留して撤回、66,600秒・31,600円の一致を別人で確認。未登録・異契約・無断切替は不採用。 | [DB](../supabase/tests/attendance_v2_payroll_contract_source.test.sql) |
| N23 | 確認・確定・公開・発行・取得は独立の担当で計5件。元の撤回直後に再取得を保留、原5イベント・監査7件を保持。切替競合で1案だけ選択し、支払の記録なし。 | [DB](../supabase/tests/attendance_v2_multi_day_reseal.test.sql) |

## 対象7件のIssueの確認結果

IDの末尾はIssue内の受け入れ条件の順番を示す。

### [#510](https://github.com/shougayaki-1/care-record/issues/510)　権限の委任（6件成立）

| ID | 観測した結果 | 関連する試験 |
| --- | --- | --- |
| 510-1 | 24セッションの初期登録から交代・喪失・外部根拠に基づく復旧まで。再認証と監査、運用者と業務権限の分離を照合。 | [DB](../supabase/tests/attendance_v2_canonical_identity.test.sql)・[画面](../tests/attendance-authority.spec.ts) |
| 510-2 | 専用付与ごとの対象・有効期間を照合。権限の合成を拒否。Webと実際のAPI・MCP・ジョブに同じ制限。 | [画面](../tests/attendance-authority.spec.ts)・[DB](../supabase/tests/attendance_v2_privilege_bootstrap_onboarding.test.sql) |
| 510-3 | 本人の権限追加と拡大、別アカウント、代理経由、承認者の重複を拒否。事前の自己一次承認は個別の根拠と範囲を確認し、独立した最終承認を維持。 | [DB](../supabase/tests/attendance_v2_duty_orders.test.sql)・[画面](../tests/attendance-authority.spec.ts) |
| 510-4 | 失効後の新規付与拒否、既存権限の停止・独立再承認、再送時の二重追加防止をDB検証。 | [画面](../tests/attendance-authority.spec.ts)・[DB](../supabase/tests/attendance_v2_privilege_bootstrap_onboarding.test.sql) |
| 510-5 | 計算・閲覧の権限を分離。Web・API・MCP・キャッシュ・CSVで確認済み75,600秒のみ。ジョブの準備では明細・合計を開示しない。少人数と重なる集団は計算前に保留。反復照会は利用者・経路にまたがるDB内の照合で拒否・監査。 | [画面](../tests/attendance-connector.spec.ts)・[DB](../supabase/tests/attendance_v2_mcp_review.test.sql) |
| 510-6 | ロック待ち5回、失効時の拒否4回。実際の給与検証用ファイルの確定と取得の競合、再送、元資料撤回を別接続で照合。取得済み資料の回収は行わない。 | [画面](../tests/attendance-group-total.spec.ts)・[DB](../supabase/tests/attendance_v2_group_totals.test.sql) |

### [#288](https://github.com/shougayaki-1/care-record/issues/288)　複数事業所と勤怠の原本（5件成立）

| ID | 観測した結果 | 関連する試験 |
| --- | --- | --- |
| 288-1 | 手入力と訪問原本の同時刻を1回のみ集計。事業所をまたぐ32,400秒、39,600秒、確定の再送と停止。付随労働を別区間とした実績を確認。 | [画面](../tests/attendance-multi-office.spec.ts)・[手順](../scripts/testing/attendance-v2-multi-office.psql) |
| 288-2 | 提供記録と本人の勤怠申告・決裁を分離し、承認済みと保留を並べて照合。矛盾のある申告中は月・日・ジョブの各確定が停止し、提供記録の受付と旧版は存続。 | [画面](../tests/attendance-multi-office.spec.ts)・[手順](../scripts/testing/attendance-v2-multi-office.psql) |
| 288-3 | 提供5時間と内勤5時間、重なる勤務と別記録を保存し、出典と通算結果を再照合。予定は別計算。 | [画面](../tests/attendance-multi-office.spec.ts)・[手順](../scripts/testing/attendance-v2-multi-office.psql) |
| 288-4 | #288 の6h実績+2h推定と締め保留、#297 の原本8.5h→9h→7h両方向を検査。本人申請、暫定更新、別人審査、権限失効をPC・スマホで10件。SQL22件で原本4件と3組の申請・決裁履歴、再送・旧版・差戻し・失効を確認。 | [DB](../supabase/tests/attendance_v2_duty_orders.test.sql)・[画面](../tests/attendance-punch.spec.ts) |
| 288-5 | 手入力・訪問、所属不明・重複時の保持と開示制限を、A01–04、A17–21、R01–03、混合正本DB試験と本人画面で照合。 | [画面](../tests/attendance-multi-office.spec.ts)・[手順](../scripts/testing/attendance-v2-multi-office.psql) |

### [#297](https://github.com/shougayaki-1/care-record/issues/297)　打刻（3件成立）

| ID | 観測した結果 | 関連する試験 |
| --- | --- | --- |
| 297-1 | 訪問前の準備・移動、提供と記録を保存し、二重加算なし。内訳は提供90分、記録15分、移動30分、準備15分。 | [画面](../tests/attendance-punch.spec.ts)・[手順](../scripts/testing/verify-297.psql) |
| 297-2 | 09時の圏外操作を10時に2回同期し原本1件を照合。端末保存・再送は専用ローカルE2Eで暗号化した合成打刻に限定。 | [画面](../tests/attendance-punch.spec.ts)・[手順](../scripts/testing/verify-297.psql) |
| 297-3 | 圏外のタブを閉じ、同じ本人が再開して未送信打刻を再送。打刻忘れ・二重打刻の申請と原本を分け、通信・本人・事業所・受付時刻の確認と担当者への連絡方法を表示。NFC・IC機器は後続対応。 | [画面](../tests/attendance-punch.spec.ts)・[手順](../scripts/testing/verify-297.psql) |

### [#299](https://github.com/shougayaki-1/care-record/issues/299)　休暇（3件成立）

| ID | 観測した結果 | 関連する試験 |
| --- | --- | --- |
| 299-1 | 全日は対象、半日は要確認、時間単位は対象外として再現。付与・繰越から残5日→4日、必要取得残2日を照合。期限の当日は期限内、翌日に超過、失効前日は残4日、失効当日は0日で計画不可。 | [画面](../tests/attendance-leave-effect.spec.ts)・[手順](../scripts/testing/verify-299.psql) |
| 299-2 | 勤務予定・給与契約の版を保持し残5日→4日、対象8時間・実働0。再送と取消後の反対仕訳3件を照合。 | [画面](../tests/attendance-leave-effect.spec.ts)・[手順](../scripts/testing/verify-299.psql) |
| 299-3 | 独自休暇、本人の申請計画、MCPの同意・本人・組織・期限・停止と監査を照合。提案での消化なし。 | [画面](../tests/attendance-leave-effect.spec.ts)・[手順](../scripts/testing/verify-299.psql) |

### [#300](https://github.com/shougayaki-1/care-record/issues/300)　勤務上限（3件成立）

| ID | 観測した結果 | 関連する試験 |
| --- | --- | --- |
| 300-1 | 既存workLimitsで休日の分離、2〜6か月の独立判定と期間不足を検証。R08の境界を画面で確認。 | [単体](../src/features/attendance-v2/work-gap/workLimits.test.ts)・[画面](../tests/attendance-work-limit.spec.ts) |
| 300-2 | 自主目標の変更と重複防止を確認。10時間と分割予定8時間を11時間上限で拒否、20時間上限で許可。実績を保全。 | [画面](../tests/attendance-work-limit.spec.ts)・[手順](../scripts/testing/verify-300.psql) |
| 300-3 | 勤務間隔、連勤、休日不足、健康管理の履歴と権限を確認。MCPの代替提案では資格・利用者・時間・上限違反の4名を除外し適格1名だけ。 | [画面](../tests/attendance-work-limit.spec.ts)・[手順](../scripts/testing/verify-300.psql) |

### [#301](https://github.com/shougayaki-1/care-record/issues/301)　明細の算定根拠（3件成立）

| ID | 観測した結果 | 関連する試験 |
| --- | --- | --- |
| 301-1 | 同一の条件付き単価と版から93件を選択し重複1件を除外。適用条件、重複と競合、欠損による停止を画面とDBで検証。 | [画面](../tests/workflow-301.spec.ts)・[手順](../scripts/testing/verify-301.psql) |
| 301-2 | #301 候補表示と #305 のCSV判定で出力精度を照合。2日各30秒は総計60秒・80/3円。確認済み月次規程でのみ27円。秒と整数分は一致、時間の9桁でも正確に表せず出力保留。年越しの再締めでは原額85,557/5円と17,112円・173バイトの検証CSVが一致。換算規程不明時は保留。 | [単体](../src/features/attendance-v2/payroll-export/csvTemplatePreview.test.ts)・[DB](../supabase/tests/attendance_v2_payroll_verification.test.sql) |
| 301-3 | 控除前306,150円、内訳6項目を各出典・締め版・単価・内外の算定区分へ照合。本人のみの許可と停止、撤回、公開の独立性を本人照会の試験で確認。 | [画面](../tests/workflow-301.spec.ts)・[手順](../scripts/testing/verify-301.psql) |

### [#290](https://github.com/shougayaki-1/care-record/issues/290)　提供記録と請求の照合（4件成立）

| ID | 観測した結果 | 関連する試験 |
| --- | --- | --- |
| 290-1 | V1で保存後に別担当が承認した提供90分、承認済み請求対象60分、残枠60分、確認済み負担30分、記録15分を区別し、本人の実働は105分。負担理由の未確認時は保留。備考のみの再承認で維持し、時間の改版で旧比較が直ちに消える。請求対象は合成の承認済み参照を使い、実請求は実行していない。 | [画面](../tests/workflow-290.spec.ts)・[DB](../supabase/tests/attendance_v2_visit_comparison_origin.test.sql) |
| 290-2 | 承認済みの提供60分を維持。記録作成は15分加算して75分、サービス延長・誤記は訂正案、理由確認中は別の照会に各1回登録。後二者は再読しても加算せず、本人の別の提供記録を送信可能。 | [画面](../tests/attendance-extension.spec.ts)・[DB](../supabase/tests/attendance_v2_extension_proposal.test.sql) |
| 290-3 | 提供・請求・付随業務の5区分で時間と判定を照合し、各6種類の版違いを保留。合成の提供記録を保存・承認し、勤怠の提出制限、理由付き例外、確定保留、解除、独立確認を別途確認。 | [DB](../supabase/tests/attendance_v2_visit_submission_gate.test.sql)・[単体](../src/features/attendance-v2/synthetic/recordWorkReconciliation.test.ts) |
| 290-4 | 6時間の提供と2時間の内勤の締め後に提供を改版し、旧8時間と暫定8.5時間、理由・再確認を保存。担当変更で旧新両方を再計算し、備考のみは維持。審査中・承認後とも時間の90→105→90分で無効な旧版が復活せず、再同期は重複0件。 | [DB](../supabase/tests/attendance_v2_recalculation_queue.test.sql)・[単体](../src/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidate.test.ts) |

## 停止と再開

新しい権限付与、案件発行、出力配布を止め、該当する利用設定をOFFにする。本人・管理者・MCPと処理待ちのジョブで新しい業務操作が始まらないことを確認する。失効時は作成済みの出力も再取得させない。確定版、旧版、差額の履歴と監査は保存する。適用済みSQLの書換え、旧承認への強制的な差戻しは行わない。

#455 の同期は対象範囲ごとに既存の受付処理を繰り返して確認した。常設のスケジュールは変更していない。再開時は対象、期間、根拠と最新版を見直し、同期の未処理分を回収して再実行で増えないことを確認する。正式導入の際は[切替の検証手順](attendance-cutover-rehearsal.md)も参照する。
