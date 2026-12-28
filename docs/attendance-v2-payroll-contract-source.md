# #573 — 給与契約別・期間付き単一算定元
#281 第11節 Q42/R25/N21–23。新しい source-selection のみで、給与や支給額の計算・決済・正式出力は行いません。既存 #230–268 / 320–323 の ordinary-only 検証業務を変更しない。正式利用は別承認。既定 OFF の独立スイッチ CARE_RECORD_ATTENDANCE_V2_PAYROLL_SOURCE_ENABLED と既存runtime switchを使用。

後続の 510〜512 で追加した内部算定の確認・出力・訂正経路は[内部算定から検証用出力まで](attendance-v2-payroll-source-verification.md)を参照。独立した確認・確定が必要で、正式給与の利用は引き続き対象外。

## 依存・真正業務
- ① #332 の専用 payroll-source-propose / payroll-source-confirm / payroll-source-read（other、同一給与契約の正規 worker binding、payroll_version 必須、専用保護発行の provenance）と既存 #201 の現在認可。一般フラグ・office configure / 旧給与計算・出力 / 本人権限から導出しない。
- #200 の給与契約 entity ID と current revision、同一使用者・職員・配属と雇用契約、対象有効期間を独立確認。保護資料を正規管理者が精査（本人、別人担当者の実証は別工程）。private admit は owner/custodian 側の入力に限り、公開/サービスロール/MCP の実行権なし・自動seedなし。
- 正規資料が選ぶ internal 又は external-confirmed registration（後者は個別の外部**結果**が検証済みという意味ではなく、確認済み外部元の登録資料に基づく選択）。独自 source / independent basis / external registration UUID の充当・raw document digest を保全、異用途/撤回への再利用不可。金額、製品名、個人資料を表示しない。対象別に明示された査読資料のみを真正なcustody担当者が用意。
- 実際のブラウザ担当案件一覧（/app/attendance-v2/admin/payroll-source）から選択、別人の提案と確認。両方で同じ case UUID・異なる stage action UUID・現在の認証済みセッションに結ぶ generic bound password proof。途中の workspace / 操作権限 / 期限再評価、成否不明は再送せず状態を確認。既存root入口は④別担当と調整し本PRでは変えない。
- 保護台帳は追記専用、RLS強制、元版/提案/確認/撤回/根拠保持。使用者行排他ロックで、同じ給与契約の全office/版を跨ぐ重複期間・競合の正式元選択を禁止。初期狭い範囲では遡及不可、既存ordinary検証casesが既にある範囲への新設定・変更と部分重複は保留。明示変更は未来/当日開始の同一使用者・職員・office/組織と全く同じ旧期間に対する exact previous UUID のみ。別office移動や部分期間切替は旧版保全を伴う別仕様の実装が必要。未承認の提案は現在値を変えない。2つの提案が存在しても更新排他で選択済み1件を守る。撤回/競合で自動的に旧選択へ戻らない。
- private resolve_attendance_v2_payroll_contract_source は将来の別途真正認可済み消費元向けだけのスコープ/期待 selection pin/current binding/readback。完全な requested期間をカバーする current source 1件のみ。途中欠損・競合・異版・撤回・旧selection・identity incident は null。不変の旧証跡を閲覧・保全する将来工程と、現在の採用を混同しない。必ず formalResultReady:false。外部登録は実際の外部確定結果の承認証跡を代替しない。内部算定も別の実算定・依存版・独立確定・出力取得権限が必要。このPRでは formal output/result のconsumerを追加しないので N21–23 の正式結果/出力直前実証は未達として保持。

## 受入（合成のみ）
1. #332 正規の新専用用途発行/別人確認で一人の対象 payroll contract に提案/確認/別の読取権限を用意。既存認可や実データの直接seedは禁止。既存7月workerを変更しない別の受入済み合成正規cohortを選ぶ。実例、実case未計算の翌月/当日からの scope で現行勤務/契約/権限を照合。
2. custodianが真正の合成内部source資料をチェックして独立basisとともに protected admit。別のブラウザセッションで提案者本人確認; 未選択、提案監査1。本人/同一人物別アカウント・他者/失効は拒否。独立確認者が実画面から本人確認し、初めて単一選択・確認監査1、別read役の実画面とprivate readback（selection pin、source、formalResultReady:false）。競合や unknown dispatch は読み取り再照合のみ、無条件再送禁止。
3. 別の真正確認済み外部元登録資料で exact old period/expected previous を指定する新提案。旧sourceは提案段階で維持。人間確認後、新source1件、旧証跡保持、旧期待pinを現在値に採用不可。外部登録時点では実際の外部給与 result は存在せず、正式利用は保留。別期間/部分重複・異契約・別tenant・無関係な grant・旧版・撤回・再利用 IDs・期限競合を否定。退会/権限失効時の各処理停止を実証。既存ordinary case/CSV等を再発行しない。
4. native strict lint, pgTAP 境界、公式型（この変更の3公開RPCだけ）、独立review、対象Web unit と真正Web→RPC→nativereadback、通常CI。現source作成段階では native/type/business 未実施。#332の正規grantと実source custody発行が成立するまで本候補は公開/Ready不可。本番/実給与/外部通信なし。

## 外部結果本体の限定接続（54003/54004）

外部元の登録・選択と、実際の外部算定結果の独立確認は別手続きである。
保護custodianは、現在の外部元を選定した #421 の金額根拠・対象月の
締め版・契約・規則・項目マスターに、別の結果原本ID・SHA-256・独立根拠ID、
外部結果の実働秒と総支給額を固定して保護受付する。
既存の #231 専用権限を持つ5人が順に review / finalize / release /
issue / retrieve。本人・同一人物の別アカウント・権限不足を許さない。
前3段階の本人再認証は案件・段階・セッションに結び付け、1回だけ消費する。
受付・全段階・出力直前に現行の外部元、#421 根拠、月締め、認可と依存を
再検査し、支給額は既存の通常制の独立検算との完全一致だけを受理する。
内部算定はあくまで比較であり、記録・出力する値は別取得した外部原本値である。
この限定方式は外部算定一般の正当性を証明するものではない。

公開RPCは担当者に限る `read_attendance_v2_external_payroll_case`、
`read_attendance_v2_external_payroll_result` と
`apply_attendance_v2_external_payroll_result`。既存の内部算定RPC・CSVには変更なし。
出力は `external-confirmed-nonpayment-v1` の合成検証専用JSONで、
外部送信、正式給与、支払、CSV/製品別テンプレートとの連携は行わない。
出力担当者にのみ結果を返し、失効・撤回・競合・旧版・異なる元・不一致は保留。
同一使用者/給与契約/重複期間で、内部算定と外部結果を並行確定しない。
最初の限定経路は30分以内の5段階、無丸め・通常制・同一期間の初回のみ。
現在の通常給与候補画面に案件の独立手続きを表示する。既存の検証機能スイッチが
すべて有効な場合のみ、現行担当者・セッション・根拠を再確認する。
発行済みの訂正/差額、外部結果の再受付による版連鎖、専用案件一覧、
本物の別人による Web→RPC→DB→読戻しは未実証/後続。
隔離済みの別人合成cohortで `scripts/testing/attendance-v2-573-external-result-regression.psql`
を使う。#231 の保護受付・本人確認、#360 の外部元選択、#421 の値選定を
正規手続きで完了した後に admit、5人が各々の正規Webセッションで実施、
verify で全5人の根拠・監査履歴を読戻す。権限・本人確認の直接seedは不可。
通常CIのACL/合成数値回帰と実画面受入を区別する。
