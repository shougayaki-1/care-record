# MCPツール・業務契約の最終設計案

基準：main [daddc8e397dde2900fc66e4d0cc329ced2399b01](https://github.com/shougayaki-1/care-record/tree/daddc8e397dde2900fc66e4d0cc329ced2399b01)、18群とQ1–100（人間の決定が正本）。第1次の実装台帳36、第2–4次の目的・費用・依存関係を再利用。**新規名・拡張名は設計候補**で、現在使用できる公開名や実装済み機能ではない。製品・DB・Issue変更なし。

## 1. 共通契約

本書のH（正式操作）は認可設計のW（通常正式）とH（重大正式）の総称。確認の違いはauthorization-and-formal-processing.mdの業務固有契約が正本。通常は本人の明示操作、重大は必要な詳細確認・既存本人確認を保持し、新しい一律承認基盤を作らない。

- 事業所、対象、期間を先に固定。名前だけで対象を決めず、許可された候補を選択する。本人IDは正規の紐付けから取得。未設定、未取得、対象外、権限なし、0件/0円を区別する。
- **R＝読取、P＝非保存の比較または確認待ち候補を保存（業務ごとに明示）、H＝利用者が行う正式処理**。readOnlyHintも実際の意味に合わせる。案を作っただけで原本更新・承認・実行成功としない。
- HはMCP Apps内で実際の人が明示操作し、既存の正式業務と同等の認可・対象・版・検証を満たせると確認できたホスト/操作に限る。通常保存ボタンは確認を兼ね、重大操作は必要な差分・影響を確認。表示だけ、会話上の「はい」、AIによる確認の自己申告を正式確認にしない。真正な確認が成立しない操作は同じ案・対象・期間を既存Webへ引き継ぐ。Q2/Q50の代替であり、正式MCP操作の採用撤回ではない。無条件なモデル向け正式処理用ツールや汎用executeを作らない。
- 通常の業務認可・OAuth主体と、外部AI提供許可（#169、事業所/提供先/機能・本人同意・停止・失効）を区別。通常画面で読める値が全てAIへ提供可能とは限らない。必要条件未成立は案内のみ。資料理解は承認された接続先AI、CareRecord側AI基盤は新設しない。
- 入力は明示事業所、選択済対象ID・本人、日/期間、必要な絞込・ページ。JSTサービス日、タイムゾーン付き時刻、締め月/契約給与期間の既存定義を維持。無指定の全データ取得なし。既存上限（例：記録366日/100件、勤務62日、請求点検20件）を保つ。新規一覧のページサイズは正規取得元に合わせる。打切り＝0件としない。
- 出力：必要な値/対象/期間/単位/状態/確認時点/根拠/次の操作。summaryとdetailを分け、detailは明示対象のみ取得。画面・会話で同じ構造結果とし、大量本文/機密添付/給与額を全初期表示しない。
- P入力は既存の型付き候補・期待版（存在する場合）・理由・資料根拠。出力は現値/変更後・対象/時点/差分・適格/未対応/不足/影響・必要な確認先。更新日時を形式的な履歴版としない。既存定義にない値/法的解釈をAIで確定しない。候補の再開は既存の案/下書き/受付を共用、汎用AI作業DBは作らない。
- Hの結果は元の正成功/既適用/保留/版不一致/対象外/無処理/不明を保持し、可能な場合は案/既存受付参照・結果版・同期/発行の別状態。通信障害時に結果不明を自動再試行せず、既存の再照会とrequest/idempotency契約を使う。各操作の実行結果はその正本から確認する。
- 一括の契約は異なる。AI候補は10件の個別結果、提供承認は20件の全件原子的操作、シフト変更は10件の選択個別、通常勤務saveWorkは100件の個別結果と不明時後続未送信。共通表示の都合で原子性を変更しない。サイズ上限は既存契約を優先し、候補/正式操作を同じ件数に見せない。
- 正式帳票は既存出力・発行履歴で取得。AIの分析レポートとは別。外部メール/Google送出など別の副作用は既存の正式処理・範囲確認を維持する。

## 2. 現行36登録：1行1登録、置換成立前の廃止なし

表中「統合」は公開名を今すぐ削除する意味でない。旧案・結果・現行接続を失わずに、同等な認可/外部提供/出力の新契約を確立後、公開名を整理する。新旧名の単なるrenameは不要。登録位置は [既存入口165–781](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/supabase/functions/care-record-mcp/index.ts#L165-L781) と第1次現行台帳（R26・候補2・案8）。配備版や実権限数とは別。 2027-01-02 18:48 JST、main d0f1dabcの登録index blobは設計時と同一であり、静的登録36・Dots接続宣言35の集合差は `get_attendance_review` 1件のみ。現在の配備・実ホスト契約・認可された業務動作はM0で確認する（[最新追補](README.md#2027-01-02-1848-jst-実装着手時の基準最新追補)）。

|ID・現行登録|現在の種別・入力→出力|維持/統合/拡張の方針｜対応群/Q|
|---|---|---|
|T01 list_workspaces|R 引数なし→所属事業所ID/名称|維持、許可状態とは別。F01 Q4,76,81 W0|
|T02 search_people|R 人物種別/氏名/ページ100→権限内候補|維持。同名・担当範囲・人の選択。F04/11/16 Q7,18,26 W0|
|T03 get_record_form|R 事業所→標準フォーム/本人スタッフ名|拡張、標準/利用者の実効schema/編集基点を区別。T10との統合候補。F04/05/14 Q7,8,24,41,59,64 W1|
|T04 find_import_shift_candidates|R 利用者ID・時刻→閲覧可能な候補|維持。候補1件から自動紐付けしない。F04/05/11 Q8,9,59 W1|
|T05 submit_record_candidate|候 単件構造値→質問/候補ID|T06とsubmit_record_candidates（1–10）の統合候補。質問/警告・結果不明時再送禁止維持。F05 Q8,9,59 W1|
|T06 submit_record_candidates_batch|候 最大10/項目別再試行ID→個別結果|T05と共用。個別schemaの正規化、対象/未知キー・不明の確認、候補と正式原本の区別。F05 Q9,44,47,59 W1|
|T07 list_records|R JSTサービス日/状態/対象→本文なし一覧、366日100件/頁|維持、本人・管理者絞込を改善。T13と部品共有、集計の意味は別。F04/06/08 Q7,10,12,40 W1|
|T08 get_record|R ID→本文/版/状態/添付件数|維持、必要な差戻し状態・理由の投影。添付実体/パスの既定非提供保持。F04/06/08 Q7,10,12 W1|
|T09 check_record_quality|R ID→必須欄/日時/予定との差|維持。AI点検は補助で請求不可/承認可の正式判定でない。F06/12 Q10,20,68 W1|
|T10 get_record_edit_template|R ID→現在版/全項目・編集基点|T03の編集モードへの統合候補、編集権限の独立投影。F04 Q7,41 W1|
|T11 prepare_record_edit|案 ID/期待版/全項目/理由→確認案|prepare_record_saveへの拡張候補、新規/下書き/提出/未承認編集/再提出/訂正案を明示区別。F04 Q7,46,49 W1|
|T12 get_record_edit_result|R 提案ID→未確認/対象変更/下書き/訂正案|get_operation_resultへ統合候補、元の結果型を維持。F01/04 Q48,49,84 W0–1|
|T13 list_approval_queue|R 期間/状態→キュー・状態別件数|維持。T07と抽出共用、状態絞込と件数の意味を保持。F06 Q10,40 W1|
|T14 prepare_record_transition|案 ID/期待版/承認または差戻し/理由|T16とprepare_record_transitions（1–20、同操作）の統合候補。既存全件原子性。F06 Q10,47 W1|
|T15 get_record_transition_result|R 単件案ID→結果|T12同様、record_transition種別。未確認≠承認済。F01/06 Q48,84 W1|
|T16 prepare_record_transition_batch|案 最大20/同一操作/全件適格→案|T14と統合候補、既存一括確認/対象版・不適格時全件無処理。F06 Q10,44,46,47 W1|
|T17 get_record_transition_batch_result|R バッチID→全体結果|T12同様、全件成功/無処理の意味。部分成功へ変換しない。F01/06 Q48,49,84 W1|
|T18 list_shifts|R 期間/職員/利用者/未割当/同期→DB予定一覧|維持、未割当と職員指定排他、本人・管理者の範囲。F08/11/15 Q12,18,39 W1–2|
|T19 get_shift|R ID→対象/全区間/状態/関連記録|維持、閲覧可≠編集可。F11 Q18,39 W2|
|T20 list_staff_availability|R 24h区間/利用者→担当登録/重複|維持、空き＝勤務可能の保証でない。既存制約の必要な追加読取。F11 Q18,19,66 W2|
|T21 propose_shift_change|R（非保存）シフト・職員・時刻候補→重複/変更前後|維持、期間比較の検査を共用、案保存と区別。F11 Q19,66,67 W2|
|T22 propose_shift_create|案 単一区間・利用者/職員/時刻→確認案|既存Webに合わせ複数区間・担当・役割を拡張。F11 Q18,46 W2|
|T23 get_shift_create_result|R 案ID→作成/同期結果|T12同様。DB正式作成とGoogle同期別。F01/11 Q48,49,84 W2|
|T24 get_shift_update_template|R ID→編集基点・全区間・役割カタログ|維持、T19読取共用だが編集権限付きの投影は別。F11 Q18,41 W2|
|T25 prepare_shift_update|案 ID/全区間変更案|T26とprepare_shift_updates（1–10）の統合候補。既存個別変更/正規確認。F11 Q18,19,47 W2|
|T26 prepare_shift_updates_batch|案 最大10、選択した案のみ個別確定|T25と統合候補。個々の基点/版、選択外不変、部分結果/同期を保持。F11 Q18,19,44,47 W2|
|T27 get_shift_update_result|R 個別案ID→変更/期限/同期|T12同様。選択案の個別結果だけ取得、一括専用結果が既存と断定しない。F01/11 Q48,49,84 W2|
|T28 prepare_shift_cancel|案 ID/取消/論理削除/理由→案|prepare_shift_status_changeへ拡張、取消と論理削除と取消解除は別の明示操作。Q18既決維持、復元は後順で既存処理を共用。F11 Q18,46 W2–4|
|T29 get_shift_cancel_result|R 案ID→取消結果/同期|T12同様。取消/解除/削除結果を区別。F01/11 Q48,84 W2|
|T30 review_billing_records|R 期間/頁→既存記録の不備・予定差、20件|維持、正式請求不可でない。予実差分に接続。F06/12 Q10,20 W2|
|T31 list_billing_unrecorded_shifts|R 期間/頁→記録紐付け要確認予定、20件|維持。欠落候補＝請求漏れ確定でない、T30と事実集合が異なる。F11/12 Q19,20,68 W2|
|T32 get_monthly_statistics|R JST年月→職員/利用者軸合計|維持。従来集計の計上意味・上限・提供許可を守る。F12 Q20,21,38 W2|
|T33 prepare_master_edit|案 対象ID/利用者名・職員名/常勤非常勤/兼務専従|既存正規登録/属性変更へ拡張。アカウント/ロール/契約/担当は別正本。F16 Q26,28 W4|
|T34 get_master_edit_result|R 案ID→待ち/変更/期限/対象変更|T12同様、名簿操作の元結果。F01/16 Q48,84 W4|
|T35 get_business_alert_status|R 本人のアプリ内通知設定/頻度/対象|維持。設定≠実配信、別人購読を返さない。F18 Q29,30,72 W4|
|T36 get_attendance_review|R 用途/資料ID→5用途の狭い許可済結果|維持。第1次のDot宣言35で未掲出の唯一の登録。原因未確認。特定許可資料の本人総額/規程候補/集計合計/休暇案/シフト案。新しい広い給与/勤務読取と同義でない。F09/10/11/17 Q13–17,27,70 W0–3|

### 旧ツール由来の拡張・統合契約（N表と重複加算しない）

|候補名|入力→必要な出力|H・権限・元正本|
|---|---|---|
|get_operation_result|R：事業所・既存の業務種別と案ID/受付参照。必要時同業務の上限内複数。業務固有の結果状態/対象/版/同期・発行別|元の7結果読取・新規領域の既存受付照会を型付きで集約。任意DB検索・新結果DBは作らない。元の結果読取権限/接続許可を保持。|
|get_record_form|R：標準/利用者入力/記録編集の明示モード、対象ID→現在schema、固定項目、ID/型/選択肢・必要時版・由来（保存済/実効既定/未保存候補）|基点の編集は現行編集権限も必要。現行UI未保存時COMPREHENSIVEの一時UUIDと入力実効DEFAULTを区別。|
|submit_record_candidates|P候補保存：選択対象/フォーム定義・構造値/項目別再試行参照・警告/出典、1–10→質問/未送信/候補ID/個別状態|既存候補/#314、対象・出典の不明を質問。警告を残す送信と正式記録への承認は別。新規OCR不要。|
|prepare_record_save|P：明示操作（新規下書き、提出、未承認編集、差戻し再提出、承認済の訂正案）、利用者/記録/関連シフト区間・担当/役割/交通費・時刻・既存全必要項目・期待版/理由→基点/差分/不足/案|正規saveReportと状態別処理。Hの対象・内容・人・版・受付照合。承認済訂正案を直接原本上書きしない。|
|prepare_record_transitions|P：承認/差戻しの同一操作、記録ID/期待版1–20、理由→個々の適格、全体確認案|既存単件/一括承認と全件原子性、H時再検査。|
|propose_shift_create|P：利用者・時刻・区間ごとのサービス/担当/役割→作成候補・不備・正規確認先|既存createShiftの範囲内。正式H・Google同期別結果。|
|prepare_shift_updates|P：1–10シフトID・基点版・改定後全区間/担当・理由→個別前後、候補、案ID|既存単件・バッチ処理、Hは人が選択した案だけ個別実行。|
|prepare_shift_status_change|P：ID/版、取消/論理削除/取消解除の別、理由→状態・関連記録/予定の影響・候補|既存toggleCancelShiftの再利用を条件。Q18復元は採用のまま後順。取消誤操作の回復価値があり共用コストが小さければ合理的。削除済み原本の新規復元基盤は対象外。|
|prepare_master_edit|P：職員/利用者・明示create/update・対象ID/元状態・既存名簿属性→候補・不足・差分|既存staffs/clientsの正式登録更新、給与/権限/契約や割当と別。Hの認可/対象再検証。|

統合を強制しない例：list_records vs list_approval_queue はデータ母数/件数/権限が異なる。get_shift vs get_shift_update_template は編集権限付きカタログの差がある。請求点検2種は異なる事実、get_attendance_reviewは特定資料と用途の別許可。**名称数だけを減らさない**。

### 業務上の境界補足（独立監査反映）
勤怠・給与固有の担当権限は N22 の対象設定と N33 の通常ロール/アカウント割当を混ぜず、元の saveAttendanceSetting（member の正規条件とowner境界等）に接続する固有責務はM2担当に一元化する。真正な本人操作の成立前に権限変更を直接実行しない。N08の補完/申請型に現行の本人clock-in/outを含む場合は、正規の当時刻・本人・対象の条件のみ（AIによる日時の推定/自律打刻/偽装を実装しない）。C44の給与根拠登録/計算は既存の正規根拠入力へ接続し、外部給与支給・送信と混同しない。

## 4. 新規業務契約候補（各行1つの候補ツール、N01〜N39）

名称は候補であり実装開始時に既存T契約の拡張で済むなら新規追加しない。R/Pは§1の事業所・対象・日/期間・権限・外部提供確認・結果共通契約を継承する。一覧と詳細を同じ目的別ツールの厳格なモードで表せる場合はまとめ、モードごとの権限・型・選択対象を分ける。Hは表記した業務の既存処理に正規な本人操作で到達するだけ。全種類の候補を1回で作ること、N39までの全追加が完成条件ではない。正式な業務範囲は18群とQであり、選定した実装スキーマが正本となる。

|新候補名・種別|入力・出力（目的と境界）|認可・Hの条件・既存処理/結果|対応・順|
|---|---|---|---|
|N01 get_workspace_capabilities R|選択事業所と質問目的（記録/勤務等の既定種別）→本人に関係する利用可/利用不可/確認要と正規案内。詳細な内部設定/他人の情報を返さない|既存mcpControl、関連機能設定/通常業務権限を参照。原因を開示できない場合は一般的利用案内。設定やトークンを変更しない|F01/03 Q4,6,52,68,82 W0|
|N02 search_manual R|検索語/現在の業務・対象画面/任意事業所文脈→ガイドID・節・抜粋・正規リンク、必要時結果ページ|既存catalog 139–171と#723–725/#777。同じ操作可能性確認はN01または当業務の読取。新マニュアルDBなし|F03 Q6,52,79 W0–1|
|N03 read_import_candidates R|list:本人送信/管理の別、期間・状態・ページ。detail:候補ID1件→状態・警告・許可された構造値/見える出典・確認先。添付元の推定収集なし|既存候補テーブル、本人/管理者の対象別権限。候補送信者と正式承認者の責務。取込済みの原本作成結果を区別|F05 Q9,59,74 W1|
|N04 prepare_import_review P|候補ID/現在状態と確認基点、利用者/職員・フォーム、修正値/交通費、出典/不明、選択して処理する候補→原本比較・不足・候補確認案|既存管理者AI候補画面・原本照合/承認の正規処理。Hは承認権限者の正規操作（送信者自己承認を意味しない）。候補の却下も既存操作/理由を使用。元候補と作成結果を既存証跡の参照で照合|F05/06 Q9,10,42,47,59 W1|
|N05 get_my_work_overview R|本人のJST日/対象月＋必要領域→今日予定/提出要/内勤・休暇/要確認日/業務履歴の最小要約・次操作リンク。給与は公開状態/導線、数値は別取得。|既存record entry、my shifts、history、readWork等の本人範囲のみ。別の総合業務DBや初期全文取得なし。F08はWeb U1/U5を再実装しない|F08 Q12,39,40 W1|
|N06 read_attendance_work R|mode=list/day。本人または権限ある管理対象、開始/終了（現行<=62日）、対象職員/グループ・page/必要状態、detailは日付/選択職員1名→正規日/期間集計、要確認、原本/内勤/補完/休暇/状態・版・次操作|readWork（attendanceWork L27–43）・workQueryと対象権限。休暇残・原本の詳細は必要時該当読取。未計算日を0としない。通常職員に他人の管理詳細を提供しない|F07/08/09 Q11–14,39,40,68 W1–2|
|N07 prepare_internal_work P|本人又は正規代理職員、日・時刻/仕事内容・申告時間、既存記録ID/版の場合のみ修正、理由→入力案・時間警告/正規候補|internalWork.saveInternalWorkと既存正本、代理/本人・通常承認。Hは正規登録、時間差の休憩確定は管理者の通常承認に委ねる。結果は記録ID/状態、承認済み扱いにしない|F07 Q11,12 W1|
|N08 prepare_attendance_events P|同一目的と選択対象の型付きcommand。本人補完/休暇申請・修正・取消、または権限者承認/差戻し、内勤レビュー（必要な実休憩）、非勤務/訪問負担の通常訂正。日・職員・既存event/recordID・pin・理由・既存unit/区間→型別差分、対象別適格・候補|attendanceWork.saveWorkは型付きevent/internal/claim（同じ正本・受付処理）。職員本人/内勤承認/勤怠管理を別判定。Hは同じ型の選択済操作のみ、最大100という既存上限・個別結果・不明停止を維持。正式手入力と承認は別操作|F07/09 Q11,13,14,47,49 W1–2|
|N09 read_attendance_recalculation R|事業所、対象/期間・既存selection→正規再計算状況/結果・保留、対象・最後の確認時点|attendanceRecalculation.readRecalculation L43–55。本人には本人の通常日状態（N06）、管理用実行状況は管理権限だけ。未知/未実行と成功区別|F09/17 Q13,14,68,70 W2|
|N10 prepare_attendance_recalculation P|対象職員/日/期間・現行対象版、実行理由、N09の参照→対象/必要性/保留・候補|既存rerunRecalculation L56からの明示操作。対象・原本・権限・時点を再検査。新規定期ジョブ/全過去再計算なし。起動だけで計算済みとせずN09で確認|F09 Q13,14,49 W2|
|N11 prepare_attendance_close P|選択職員と期間・版/既存受付prior・締め後訂正理由・閉鎖要件の照会→要確認日/正規状態・締め可否/保留、本人確認案|attendanceWork.saveWorkのclose。既存期間/原本状態・保留・権限を正規処理で確認。既存の1操作ごとの結果、旧の多者決裁制度を復活しない。既存原本訂正はN08等の別正本|F09 Q14,46,47,68 W2–3|
|N12 read_payroll R|mode=register:締め月/許可対象絞込/頁。mode=target:staffId+contractId+periodStart/End→正式一覧・候補状態・必要な根拠/内訳/保留・pin/既存版。|normalPayroll.getPayrollRegister/getPayrollTarget。payroll_readと対象権限を別確認、外部提供の明示条件、一覧に個人明細全文なし。未設定契約/保留を消さない|F09/10/17 Q15,16,40,68 W2–3|
|N13 prepare_payroll_materials P|staff/contract/period・現行previous/basis・既存facts/根拠、明示訂正事項→正規候補更新の根拠/差分/保留|normalPayroll.savePayrollMaterialsによる既存正式計算準備。Hはpayroll_manageに限り既存条件/版確認。AIが額や勤務実績を発明せず既存計算結果をN12で確認。新給与エンジンなし|F10 Q15,46,53,70 W3|
|N14 prepare_payroll_stage P|選択対象のstaff/contract/period・statementId・pin、stage=review/finalize/releaseを明示、選択複数なら対象別→対象/金額根拠/保留/差分・人の確認案|normalPayroll.applyPayrollOperation（L121–131）、既存確認/確定/公開は別処理・版/給与権限。Hでは重大操作の明示的な確認を維持。公開済と支給を混同しない。対象別結果/版を再照会|F10 Q15,16,46–49 W3|
|N15 read_my_payroll R|本人の公開済明細の月/期間list、detailは本人明示選択のstatement/version→正規公開値・必要な内訳/根拠・過去版比較。必要な対象だけ|getMyPayrollStatements L151–160。現行get_attendance_reviewのgrossYenだけの許可を暗黙拡張せず、本人/外部提供の別契約を成立させる。非公開候補、支給・振込不明は返さない。退職後の既存別認可を混ぜない|F08/10 Q12,17,40 W2–3|
|N16 prepare_payroll_statement_export P|選択staffId・statementId/既発行・新規発行区分・prior・requestを既存形式で確認→既存帳票の発行状態/対象の確認案|normalPayroll.downloadPayrollStatement L134–147。payroll_manage等の実際の発行/読取区分と外部提供許可。Hの既存発行履歴・CSV、既発行再取得と新発行を区別。既存本人公開明細も正規経路を維持。外部給与送信なし|F10/12 Q16,21,46,48 W3|
|N17 evaluate_shift_plan R（非保存）|選んだ期間の現行予定、対象/利用者/職員区間、候補案1つ又は比較用複数→既存重複/担当/上限等判定、未割当・変更量、利用できない条件と要確認一覧|T18–21の限定読取と既存予定/勤務規則。勤務負担/希望は正規に取得できた値のみ。既存の単件・一括正式案はT22/25/26に接続。新solverはQ67の必要性が実証された時だけ同契約へ追加|F11 Q19,66,67,69 W2|
|N18 read_business_statistics_detail R|集計軸（職員/利用者）・明示対象/期間/比較期間・必要指標/ページ→正規集計・定義・母数/取得状態・選択時行詳細|T32既存共通統計関数/統計画面。正式勤怠給与集計とは別。氏名・対象別行が含まれる場合は現行「合計のみ」からの開示拡張を承認・認可確認後。任意SQL・BIエンジンなし|F12 Q20,21,38,40,71 W2|
|N19 read_shift_variance R|年月・既存スタッフ/利用者絞込・差異種別・ページ、detailの選択原本/予定→差異件数と確認対象、原本導線|既存統計/予実管理・ShiftVarianceViewの正式分類。T30/31点検の件数と意味の違いを保持。既存対象読取の権限及び外部提供|F06/11/12 Q10,19,20,68 W2|
|N20 prepare_official_export P|明示した既存出力種別（提供記録PDF/CSV、シフトPDF、統計CSV等）、対象・期間・既存フィルター、指定書式→対象範囲と既存出力確認先/既存出力物の参照|既存各帳票/CSV/PDF処理と出力権限、正式出力監査。Hが必要な外部保存/発行と読取専用再取得は別、対象範囲を表示。Google外部書込/汎用資料生成は新設しない。AI独自レポートはホストで作り正式帳票と区別|F12/14 Q21,58,64 W2–3|
|N21 read_work_configuration R|事業所・明示設定目的（利用/対象/規則/休日/上限/休暇等）・必要時職員と有効日→現在/既定/例外・既存版/対象条件・未設定|getAttendanceSettings/readWorkSettings、owner/対象別権限を保持。本人の反映済み状態のみ必要ならN06。全規則同時公開不要|F13/17 Q22,23,27,60,68 W1–2|
|N22 prepare_work_configuration P|既存の設定種類に限定した候補項目・対象/期間・版/pin・根拠・例外→正規の現在値差分、適格/不足・対象/期間影響、6分類|saveAttendanceSetting、saveWork settings。各設定の現行権限・期間/優先・正式保存単位を維持。Hで元の型付き設定だけ。汎用設定CRUD/DSLや別規則正本を作らない|F13/17 Q22,23,27,60,61,63,65,68,69 W2–3|
|N23 read_payroll_terms R|選択職員/契約・対象時点や適用期間→現在と既存契約版・適用条件/未設定。必要な設定項目のみ|normalPayroll.getPayrollTerms L48–55を正規対象範囲へ限定投影（一覧権限を個別の権限とみなさない）。給与情報の提供許可別|F10/13/17 Q22,23,27,61,62 W2|
|N24 prepare_payroll_terms P|対象staff/contract/previous/from/until・既存policy/改定理由・出典の条項/期間/例外、選択複数なら個別版→#287の差分/既存条件への対応、不足、6分類、影響|normalPayroll.savePayrollTerms L57–69（旧modeに戻さない）、payroll_manageと既存適用境界・確定履歴保全。Hは対象別の既存契約保存・結果、正式給与額を生成しない|F13/17 Q22,23,27,60–63,65,69 W2–3|
|N25 prepare_form_update P|対象利用者・現在schema基点（保存済/未設定/実効既定）、現行7型・ID/ラベル/選択肢/必須/補足、追加/変更/置換の候補、資料該当箇所・複数対象の個別差分→候補検証/プレビュー・固定メタ対応/既存キー/タグ/未対応/影響|既存FormItem・saveClientForm、同じ意味のID維持、削除/型変更・タグ影響を実関数で比較。フォームは一般の適用日/履歴版を持つと仮定しない、現在値再照合・既存正式保存。Hは対象設定権限者。過去原本/値を変更しない。帳票書込は別|F14/17 Q24,27,42–44,58,64,65 W1–3|
|N26 read_shift_patterns R|対象/周期・ページ/必要なID→既存ひな形と全区間・担当、発生条件/既存期間。詳細は指定した対象だけ|既存getShiftPatterns、シフト管理対象/許可。期間の終端の既存仕様・ID保持。F11共通カタログ|F15 Q25,39,66 W2（P2の必要読取先行）|
|N27 prepare_shift_pattern P|文書由来の反復周期/明示例外/利用者/時刻・区間・担当・役割、既存pattern ID/基点→既存表現可能なひな形候補・不足・差分|既存createShiftPattern/updateShiftPattern。RRULEを新規実装しない。Hで現行設定単位・確認者/権限。ひな形保存≠月次展開|F15 Q25,42–44,66 W4|
|N28 preview_shift_generation R|選択対象の年/月・現在ひな形/比較案の既存成立範囲→現在または案の発生日/件数・既存予定との確認事項/日跨ぎ|既存previewShiftsForMonthを共用。正規のpreviewは発生件数であり正式展開の作成/更新/失敗件数ではない。手編集保護を含む影響が未計算なら不明|F15/17 Q25,27,69 W4|
|N29 prepare_shift_generation P|選択年月・既存ひな形/現行状態・対象範囲、月次展開の確認→発生/既変更保護・必要確認、正式展開案|generateShiftsForMonthの既存処理。Hのみ、件数・新規/更新/skip/失敗・同期別結果を既存正本で確認。対象月全削除や勤務原本生成なし|F15 Q25,47–49 W4|
|N30 read_master_settings R|明示の職員/利用者/指定カタログ（サービス・区間役割等）/担当・交通費の対象/ページ→必要属性・状態・出典、名簿未連携・null/0を区別|既存staffs/clients/clientSettings等の読取と各管理範囲。その時必要な対象だけ取得。割当全件置換用の完全性は別途確認。名簿役職/勤務役割/権限を混同しない|F16/11/14 Q26,60,65 W2–4|
|N31 prepare_client_assignments P|利用者・選択された担当集合の現在値と変更候補/通常交通費、対象ID/既存状態、例外・理由→対象差分・未取得/0・全件置換の通知と案|既存saveClientAssignments。完全取得・元の非対象ペア保護、正規対象権限。Hは利用者ごとの既存保存。既定円と実績交通費・給与を変更しない|F16 Q26,44,65,68 W4|
|N32 read_role_permissions R|明示対象のロールまたはアカウント、業務目的・範囲→現行権限と所属/付与根拠の許可済要約・設定場所|既存roles/getAccountOverview/read_attendance_access等の異なる正本を必要最小投影。権限閲覧で権限付与ができるとはみなさない。秘密・他事業所・機密一覧は返さない|F16 Q28,52,68 W4|
|N33 prepare_role_update P|既存ロール定義または対象アカウント割当（別型）、現在版/状態、明示された追加/解除・職務分担の根拠→差分、過不足、対象と影響・不明|roles.updateOrgRole/accounts.updateMemberRoles等の既存正式処理。権限付与・解除の現在権限/対象、重大な明示確認。AI自身への許可変更や特権付与を自律化しない。真正な確認が成立しない操作はWeb。既存アカウント招待/本人紐付けは正規の別処理|F16 Q28,43,46,81–83 W4|
|N34 compare_payroll_scenarios R（条件付き）|範囲を限ったstaff/契約/期間、既存設定と複数の未保存候補（版/根拠）→非保存試算の成立範囲・正規額/差分、または未計算/不明・構造影響|Q27/70の必要性と正確な非保存計算の成立が確認できる場合のみ追加。現行旧trial RPC撤去済み。未成立ならN12/22/24の構造比較に留め、金額推定をしない。確定履歴と正本を更新しない|F17 Q27,69,70 W3後段条件|
|N35 read_business_notifications R|本人/許可事業所・期間/状態・ページ→読める通知/既存点検状況、必要な確認先。T35の設定取得と分離|既存業務通知の本人/対象境界を維持。通知本文の機密提供は必要性確認。件数0と未実行、対象外を区別|F18 Q29,30,71,72 W4|
|N36 prepare_business_alert_preferences P|本人の既存購読種別/日次週次・停止/選択事業所、現行状態→差分/有効対象・案|既存setBusinessAlertPreferencesと本人停止を再利用。Hは本人の明示変更。定期AI点検の事前許可は対象/頻度/範囲が別、既存購読を根拠に無制限の自律読取をしない|F18 Q29,30,71–73 W4|
|N37 read_business_checks R|事前選択した既存業務目的（例：提供未承認、未割当、締め保留、設定不足）・許可対象・期間→既存点検/原因/次の操作、可能な場合は同じ定義で前回比較|F06/09/11/12/17の既存読取・診断を統合表示する場合のみ。独立全データ診断/汎用ルールエンジンなし。定期点検は既存購読/停止、外部接続先での明示範囲だけ。正式変更や無断通知の実行なし|F03/18 Q6,29,30,68,71–73,75 W4|
|N38 read_office_configuration R|選択事業所と設定種別（一般/参考統計/サービス・区間役割カタログ/帳票設定/Google連携状態等）、必要な対象→正規現在値・未設定/確認状態・選択肢と手順|既存settingsSections/organization/google/serviceTypes/staffRoles等。提供先制御はN01に接続、OAuth資格情報・機密設定本文は返さない。現在状態と外部同期の実成功を区別|F03/13/16 Q6,22,26,52,60 W2–4|
|N39 prepare_office_configuration P|明示した既存通常設定の種類（事業所名称、参考統計設定、安全なカタログの追加/更新、利用者帳票の設定等）と対象/現在状態、値・理由・根拠→既存値差分/影響/不足・同じ保存単位の案|既存organization/serviceTypes/staffRoles/clients等の業務処理と通常設定権限。Hは正規操作。Google接続や所有者移転、事業所削除、再認証/AI提供許可操作は別の現行手順で行い、MCPに自分の開示や権限を有効化する直接経路を与えない。実績/給与正本変更は別|F13/16 Q22,26,60,63 W3–4|

補足：N34は追加しない結果も正常な設計判断（Q27/Q67/Q70の条件に従う）。N37はN01/N06/N09/N19/N21等から取得済みの結果を会話側でまとめられるなら独立追加しない。N02の設定検索・N22/N24/N25の差分/6分類は同じ表示部品/出典契約であり、新規のgenerate_config/parse_document/query_allを作らない。個別領域だけの候補保存を異なる機能に同じ実行入力として送らない。

## 5. 具体的な逐次開発・18群を落とさない順序

公開名の机上計算は、全36のうちT03/10、T05/06、T14/16、T25/26の4組、7個の結果ツールを1個への統合が安全に成立した場合、既存由来26。N表39件（N34は明示条件付き、N37ほか既存拡張で代替可）で**候補上限65**。これはツール数の達成目標ではない。既存36を全て先に改名する工数も、新規39を全部追加することも要求しない。正式Hのために公開された無条件実行名はこの数には含めない。権限/出力/確認経路の違いが必要なら個別の結果契約は残し、互換名を永久に増やさない。新規/変更各1件について既存契約で足りるかを最初に短く判定。

|群・優先|初期/後段のツール・機能|完遂確認|
|---|---|---|
|F01 P0|T01/T02/T36確認、N01、既存結果の共用、既存認可/外部提供/ホストの真正確認|合成の本人が適切な事業所を選択し、現在利用可能な機能/使えない理由を判別。結果照会と停止/失効が正しい。現行36登録と実接続を分けて記録。|
|F02 P0|候補/比較/選択/本人確認/結果の表示、T12等の既存結果と正規Webリンク使用|実業務1件で候補→人→正規処理→結果。対応ホスト/不対応のテキスト+Web、失敗・結果不明時の回復。正式処理成立と見た目の完成を別々に判定。|
|F03 P1|N02/N01と業務ごとの状態/理由|「設定はどこ/なぜできない」→既存ガイド/現在状態→対象付き解決操作。Q52/79。|
|F04 P1|T03/04/07/08/10/11/12拡張|予定から記録新規/提出、差戻し訂正/再提出の同一対象と既存版、原本と結果確認。|
|F05 P1|T03/05/06、N03/04|合成資料→既存schema/質問→候補送信→正規権限者の比較/確認→原本/証跡。|
|F06 P1|T09/13–17、T30、N04|不備/対象版→選択、単件、一括（全件原子性）、承認/差戻し→個別/全件結果。|
|F07 P1|N06/07/08|内勤本人入力、補完・休暇申請、管理者の正規承認/差戻し、実休憩確認、既存結果。|
|F08 P1|N05/06/15、T07/08/18|「今日何をする」→予定と未提出、対象日を選択、関連入力/申請→更新結果。給与は本人公開値のみ。|
|F09 P1|N06/08–12、T36の狭い許可済資料|管理期間要確認→既存正式訂正/再計算/承認、締め準備、阻害原因解消、月締め/締め後訂正→受付結果。|
|F10 P1|N12–16、N23/24。既存T36の本人資料維持|営業日/締め翌日以降の給与期間、契約・根拠、正式計算候補、レビュー、対象別確定/公開、本人明細・帳票発行。正式支給ではない。|
|F11 P1|T18–29、N17/19、N30カタログ、復元後順|欠員/複数区間・候補比較→選択した正式変更、取消/解除・同期別結果。期間一括は既存選択処理、solverはQ67条件。|
|F12 P1|T30–32、N18–20|指定月/対象の正規値、差異/理由/必要な原本、グラフ/正式CSV等とAI派生レポートを分離。|
|F13 P1|N21–24/38/39、N02、各領域の候補|資料/自然語→根拠付き候補・不足/6分類/期間と例外→編集/確認/正規保存。未対応の規程を固定設定に押し込まない。|
|F14 P1|T03、N25/20|紙の項目→既存フォーム型・固定実績項目区別→対象別候補/ID/タグ/影響→人の既存設定保存。複数対象の採否を個別確定。|
|F15 P2|N26–29、T18–29共用|勤務表→反復例外/発生数→既存ひな形保存→月次正式展開→結果/同期。|
|F16 P2|T02/33/34、N30–33/38/39|名簿・担当/既定交通費・権限の資料候補、正本の個別登録/更新/対象の明示、結果。給与条件はF13。|
|F17 P1|N09/12/21–25/28、既存の正規比較、条件付きN34|現在と変更後を対象/期間/設定/保留で比較、構造影響と正規非保存試算を区別。未成立時は金額を推定せず。|
|F18 P2|T35、N35–37、F03/06/09/11/12の読取共用|既存通知/点検/停止、本人の設定、認可範囲での定期結果・必要な異常通知、改善候補。既存の過去比較を活用し無断変更なし。|

**W0（同時に最小の接続層・代表業務）**：現在の登録、実接続での能力、本人/事業所の選択、既存候補と結果、Appsの真正確認の小さい合成ケースをまず実証。T01/02/05/12など既存を利用し、F04の提供記録1件下書き/提出とF06の承認を1つずつ確認。同時にF03ガイド検索を接続。全結果名の統合を全担当の先行条件にしない。

**W1（本人・記録・フォーム）**：T03/10/11の新規/既存記録の入力基点、T05/06候補送信、N03/04の管理者確認、T14/16承認、N05–08本人の今日・内勤/休暇、N25のフォーム候補。本人確認経路未成立のホストはWebを使い、成立したものはAppsの結果まで。先行N21/23の必要設定読取・候補は独立に着手可能。

**W2（業務集約・管理・シフト・分析の並列）**：C/F09のN06/08–11、D/F10のN12/15、E/F11/12のT18–32・N17–20、F13/17のN21–25。各担当は既存正規処理・型を独立利用。W1の全面完成まで待つのではなく、必要な認可・対象・候補/結果の基点だけを共有。現行UI V5 #844/#845/#846統合branch、#847/#848進行中などのファイル所有を遵守。実装開始時にmain/PRの実状態を再照合、Web UIを別担当が再実装しない。

**W3（正式締め・給与・設定など重大操作の全業務）**：N11、N13/14/16、N22/24/25/39の正式候補/差分/影響と本人操作の成立。既存権限/給与・原本/版/期間を保持し、元確認を省略しない。厳密非保存試算N34は成立性/需要確認後のみ。未成立を理由に通常の読取や構造比較を止めない。

**W4（P2・必要な後続幅）**：N26–33、N35–39。F15は既存ひな形、月次展開の結果、F16は名簿/担当/権限設定、F18は既存購読と改善点検。F11の取消解除は正規復元を共用し採用維持。使える共通読取はW1–3から先行可能。全群を別プロジェクトにせず、正式処理の表示と共通結果照会は一度だけ作る。

## 6. 共通Qの対応（個別ツール表と併用）

- Q1–5：目的別MCP、正規本人操作、不要な重複整理、通常業務認可と外部提供、使われる小共通UI。§1/2とF01/02。
- Q6–30：各T/N行と18群完遂。選択型の正式処理範囲は既決を保持。
- Q31–40：構造化結果の表示、共通UI、ホストサイズ、テキスト代替、リスト/詳細、絞込、グラフ/カレンダー、必要時取得。共通部品が増えても業務ロジックを重複させない。
- Q41–50：各prepareの型付き入力/候補・差分・選択、画面/会話の同じ候補、真正な人の操作、各業務固有の一括意味、結果/再照会・必要時Webへの文脈引継ぎ。§1/3。
- Q51–59：ホストAI、手順検索と必要正規値、決定的ルール、根拠/不明/質問/資料理解・既存候補と原本の分離（N02/03/04/25等）。
- Q60–70：領域固有の設定資料・契約・紙フォーム・シフト案、6分類、既存の構造影響/正規試算の区別（N17/21–29/34/38/39）。
- Q71–75：事前許可の読取/定期/通知・改善候補、正式変更本人確認、既存候補・結果/履歴。N35–37と既存業務状態、別のAI学習基盤なし。
- Q76–90：現行36を明示的に整理。各業務固有の既存Action/RPC/型を共用し、DBを汎用化しない。外部AI固有許可の必要条件、正式処理/監査、通常アップデート、V5と依存調整。
- Q91–95：変更範囲に限定して既存CI/契約試験、WebとMCPの同じ型・業務結果、実対応ホストの明示操作成立/結果不明、非対応代替、PC/スマホ/タブレットの代表・必要な異常。定義肥大化/過剰取得は測定し、利用実績を伴わない性能値は断定しない。
- Q96–100：既存Issue/PRの責務と新規候補名を追跡し、同等な既存処理を再実装扱いしない。後継・依存・業務完遂を受入にし、設計をリポジトリ内で参照可能にする。今回は資料の設計のみ。

## 7. 現行の正規処理・固定根拠（実装側の確認開始点）

- [ai-import-mcp](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/docs/ai-import-mcp.md#L7-L19)、[#169](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/docs/mcp-data-policy-169.md#L5-L22)、[#314](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/docs/mcp-assigned-candidate-evidence-314.md)、[#316](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/docs/mcp-launch-readiness-316.md)
- [記録saveReport入力/検証](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/reports.ts#L94-L112)、[既存edit案](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/docs/mcp-record-edit-182.md)、[承認/差戻し案](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/docs/mcp-report-transition-183.md)
- [readWork](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/attendanceWork.ts#L27-L43)、[型付き勤務処理/結果照会](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/attendanceWork.ts#L54-L130)、[workQuery/workMutation](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/features/attendance/work/contract.ts)、[recalculation](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/attendanceRecalculation.ts)
- [現行給与権限/契約](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/normalPayroll.ts#L25-L69)、[一覧/対象/候補/正式計算レビュー・確定公開・帳票/本人](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/normalPayroll.ts#L86-L160)、[5用途限定型](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/supabase/functions/_shared/attendance-review.ts#L3-L43)、[#287比較](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/docs/attendance-v2-policy-review-diff.md)、[旧trial撤去](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/supabase/migrations/20270101014463_retire_superseded_attendance_operations.sql#L269-L287)
- [シフト単件比較](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/docs/mcp-shift-change-proposal-177.md#L3-L5)、[一括案](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/docs/mcp-shift-batch-184.md#L3-L7)、[取消と解除の既存処理](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/shifts/crud.ts#L144-L175)、[ひな形](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/shifts/patterns.ts)、[展開と結果](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/shifts/generation.ts)
- [月次統計の定義](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/docs/mcp-statistics-185.md#L3-L7)、[設定保存/権限](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/attendanceSettings.ts#L22-L74)
- [利用者フォーム/担当の現在値と仮ID](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/app/clients/%5Bid%5D/clientSettings.ts#L13-L65)、[フォーム/割当保存](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/clients.ts#L109-L175)、[roles](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/roles.ts)、[accounts](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/accounts.ts)
- [業務通知既存条件](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/docs/mcp-business-alerts-188.md#L3-L9)、[本人通知設定](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/app/actions/mcpBusinessAlerts.ts)、[既存ガイド検索](https://github.com/shougayaki-1/care-record/blob/daddc8e397dde2900fc66e4d0cc329ced2399b01/src/lib/manual/catalog.ts#L139-L171)
