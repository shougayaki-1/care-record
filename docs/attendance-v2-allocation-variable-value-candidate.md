# #303 — 変動項目の確認済み原本から個別金額候補へ（460–462）
## 対象と既存制約
440/450/451により、本人が正本の訪問件数、距離、実費を提出し、別人が独立確認・限定閲覧できる。従来401の `validate_attendance_v2_payroll_ordinary_value` は361の全項目に金額値を要求し、手当/経費は月次・固定値のみ。正規のvisit/distance/actual-costを固定額・0へ置換、masterから削除、または同一契約の完全給与総額まで求めることはしない。本leafは401/422の機能・旧給与/正式出力/CSV・既存アクセス定義・提供記録を一切変更しない。

新規460/461の単価・規程の独立確認と462の個別候補（現行締めに関する現在の権限内の原本1件）のみを実装。月全体の対象原本が完全に網羅されたこと、法定額、控除前総額、正式採用や支払は結合しない。賃金を割増基礎へ算入することを確認しても、その基礎額への実際の加算・割増の再計算は**別工程**であり、既存の給与候補に個別額を足さない。

## 1. 個別項目の正本・権限・人間確認
- 現役 #330のworker binding、同一canonical本人/雇用/配属/事業所の #231 payroll binding、対象月に有効な #360 **内部**算定元と確認済み#361のitemId/economicKey/valuationUnit/basisTreatment/creditTreatment/stackingMode/rateRuleRef/sourceRefを完全一致で解決する。外部の正式結果/算定元では候補額を出さない。既存の固定値原本や既存の数量申告原本を新たな単価原本に使い回さない。
- 460はactual-costの全額原精度扱い規程（単価nullを明示）、またはvisit/distanceの明示された単価（非負の十進文字列、整数部最大1,000,000、小数6桁以内）の限定形式。単価・原精度を強制丸めしない。経費は正本でexpense/not-applicable・充当なし・併給規程該当なし、賃金手当はinclude/credit none/coexistのみ（単純な項目としての数量×確認済み単価）。手当名による割増基礎除外、複数充当、最大/優先/逓増、上限/一部実費・税/通貨変換、終端丸め規程の未解決はHOLD。0は独立確認された明示0だけ、欠測を0としない。
- 保護管理者が**新変動単価の独立した原本・規程・独立証拠・変動資料への明示適用権限証拠**の4種類を保全し、専用private intakeで現役固有の提案/確認grant versionを指定する。既存#400 “給与契約の単価・支給額根拠” のpropose/confirm/readを用途どおり利用するが、旧固定だけのgrant/根拠から変動資料に自動移行しない。対象者、提案者、確認者は別のcanonical本人。提案者・独立確認者の実セッションで保護原本に付されたopaque受付番号が完全に一致することを照合し、決定固有の再認証により同じ値・規程の提示を提案→独立確認する（Webで単価編集や本人の数量/領収原本を表示しない）。受付から30分、前後再観測、旧版・撤回・失効・不明を拒否。保護管理者の登録/取消監査、本人のなりすましなし。
- 変動資料の独立した閲覧許可も必須。private reader authority受付で、当該の**単価政策版**に対してpolicy-readのgrant version、または変動候補読取の#231 candidate-readと#330 allocation-readの両version（同一現役閲覧者）を明示して別原本・独立根拠・fingerprintに束縛する。旧固定資料だけの権限・generic role・一時的な権限保証から自動推論しない。権限交替は新しい独立保護受付とgrant pinを要求、撤回/失効後は旧権限にフォールバックせず、政策の過去確認履歴は保持する。
- 全7つのprivate台帳はFORCE RLS/ACL否定・追記専用。全new原本UUIDは単一共通証拠registry PKで、policy・reader・withdrawalの横断再利用/競合を拒否。旧401/450の証拠キーと重複を受付時・現在読取時に拒否する（旧領域を書き換えない）。過去の提案/確認のissue決定・独立確認・保護原本/旧grant/event-time範囲・action ref、実セッション、監査ID/時刻を履歴から照合する。前任者の現在権限を要求して過去確認を消さず、監査証跡が取得不能なら確認済みとは扱わない。

## 2. 個別金額候補の読取
- 462では元のordinary payroll candidate context（現行の確定締め、#283時刻閲覧＋#400給与候補閲覧）と、#303の当該確認済みclaim閲覧を独立確認する。さらに上記独立変動read materialと正確な現在のgrant、source/master/item/policy、対象の締め日についてvisit-duty/workのsourcePin・assignment/employmentを厳密に一致させる。月全体の計算に値を流さず、原本1件に限定する。
- V1 sourceはemployer lockだけでは保護されないため、単価政策/算定元の後に源泉のbasis、現在seal、claim detail、actor、explicit authorityとpayroll contextを再観測。sourceの変更、旧seal、撤回/失効、別組織/別人、政策不足/未知はdenied/heldで数値を返さない。何件あるかの総件数は返さず、現在の明示権限で読める候補のみに上限付き継続を用意。21件目も終端でexactに再観測する。
- 返すのは原精度を保った数量/実費・単価の文字列と最小の確認済み分類。サーバーでBigInt有理数（数量×単価、実費全額の場合は単価なし）の個別額を計算、浮動小数・切捨てなし。個別額の分母/分子を保持し、0/未確認を区別する。給与総額/全月網羅/支払を常にfalse、正式給与不可。給与算定画面の明細へ転記する操作は追加しない。
- 既定OFF `CARE_RECORD_ATTENDANCE_V2_ALLOCATION_VALUE_POLICY_ENABLED`（global V2も必要）の勤怠トップの専用入口→保護単価資料提案/独立確認/読戻し。給与候補詳細からの追加個別候補は、global・従来の給与候補・allocation claimに加えて `CARE_RECORD_ATTENDANCE_V2_ALLOCATION_VALUE_CANDIDATE_ENABLED` と明示二重権限の現在の保護原本がある場合だけ。未承認原本や権限不足からリンク/件数/単価/明細を推定しない。既存の給与候補は従来固定範囲として残す。新規RPCの型は隔離native適用/公式生成後のみ更新、現在は限定adapter/strict Zod。

## 3. 合成受入の残り
- 検証基点は #602 exact、未マージ時のsource stackのみ。460–462未適用、正式型gen未・本番DB/V2/給与支払/外部正式採用なし。TAPはschema, ACL, material独立, 政策の狭い許可形式, 不正原精度/役割・推定拒否を準備。真の人間確認とnative/Browserを実証したとは扱わない。
- 新9月logical cohort: 既存8月実証を再演せず、明示時給+4区分だけの通常計算Aと、実際の別人確認済み2訪問/visit1と0/距離10.2000/実費500と0の別B raw源泉をまず独立確認。Bのこのleafで月締め後の候補を読戻すにはBにも別の完全な月締め/関連権限と最新個別原本を揃え、対象項目の明示単価・全額pass-through、合法な分類・併給/充当なし、原本別reader authorityを独立確認する。既存Aの単価/雇用/締め証跡をBへ流用不可。
- 実験では明示内部選択、正当な項目分類/原本と単価を独立確認し、本人申告→別人確認→閉月→変動候補のGET readback。値は（合成で人間確認した単価の場合のみ）例えば10.2000km×20.2500円/km=4131/20円、実費500円（全額pass-through）、明示0件の候補0円。給与総額には合算しない。元seal変更、source/master変更、政策撤回、reader authority引継ぎ/失効、旧固定材料/同一UUID再利用、同一personの別account、未知の手当・期限切れ、操作再送・旧台帳不変を確認。必要な資料・役割が揃わなければ当該項目HOLDを維持。
