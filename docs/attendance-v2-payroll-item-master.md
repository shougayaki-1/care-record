# #301 / #302 / #303 — 支給項目・原精度の独立正本
#281 第11節 Q39/40, R22/23, N14–18。既存 grossPayComponents（有理数）、premium-overlap、approved-allocation-trace、および #549 の架空試算は再実装しない。給与契約に対する確認済み全項目masterと規程版、専用提案・独立確定Web経路を新設する。給与額、法的適用判断、法定不足額、実費や支給結果、支払い・CSV外部送信なし。初期OFF、独立 CARE_RECORD_ATTENDANCE_V2_PAYROLL_ITEM_MASTER_ENABLED と既存runtime switch。

①332専用 payroll-item-master-propose/confirm/read（other、実#231給与契約bindingかつ4 source proof、exact protected role provenance）と既存#201 current candidate。#573算定元選択とは別（相互依存なし）。将来の正規計算は両方の独立版を固定。Q38正式比較は①解決済通常規則版、③個人正式暦/実勤務表版、②確認済実働/必要全期間と外部申告証跡の正式供給後、既存比較kernelと接続する。旧単一時給ordinary・実帳票は変更しない。

## 入力の狭い初期範囲
- 保護管理者が全体の契約適用項目inventoryと独立確認basis、支給規程・法的根拠資料を実際に確認して提出。canonical item ID と underlying economic key で重複拒否。名称/時間だけから法的分類を推論しない。項目ごとに基本給/手当/法定割増項目/実費、数量単位、基礎算入/除外/対象外と別根拠ref、法定充当なし/根拠確認済み候補と独立ref、併給/固定最大/優先/乗算順序の明示群と順序、適用単価規則ref、元資料ref。実費は賃金基礎対象外・充当なし。群競合/重複順序・必須資料/根拠欠損を拒否。項目名で法的承認をしない。給与額、実単価、割増率はこのinventoryに入れない。実値/法的充当可能額・不足判定は別の正式consumerで本人/規程・法令照合が必要。
- Q40 では、勤務時間・時給・日別金額・各割増の原精度を保つ。`timeMode` は `none` に固定する。金額の設定は下表の3種類。既存の規程参照を新しい方式と解釈する移行は行わない。
- 最大100件の完全inventory、同一給与契約/使用者・有効期間、1 current masterのみ。未来/当日開始の exact previous full-period変更、または非重複期間新規だけ。途中期間切替・遡及・既存ordinary検証case重複は初期hold、別計画で旧版保全/差額。新提案は現行を変更しない。別人確認のみ更新。委任/権限/資料/期間/版競合は保留、撤回して旧版に自動fallbackしない。保護source/independent/policy/withdrawalキーは追記専用、RLS強制かつruntime非公開table。

## 端数規程と検証用の金額（#301・#573）

| マスターの設定 | 月額の扱い |
|---|---|
| `none` | 原値をそのまま使う。円未満があれば整数円を必要とする検証手続きは保留する |
| `documented-final-held` | 規程の参照を保持する。計算方法は推測せず、金額の処理を保留する |
| `confirmed-final-yen-ceiling` | 明示的に受け付けて独立確認した内部算定の規程に限り、経費を除く月総額の円未満を最後に一度だけ切り上げる |

新方式は事業所に既定の規程を設定しない。[#281 第11節](https://github.com/shougayaki-1/care-record/issues/281) の Q40・R23 に従い、合成の確認資料で適用範囲、処理段階、単位、方向を特定した検証に限定する。法令や特定の事業所がこの方法を指定しているという判断は含まない。

1. 650 では、既存の保護受付で同じ契約・有効期間の規程版を `amountRuleRef = policyBasisId`、独立した根拠を `amountBasisId = independentBasisId` として照合する。元資料を含む3つの参照の兼用・再利用を拒否する。別人が対象版を確認する前や撤回後には使えない。
2. 422 の金額候補では、マスター版・契約・対象期間・元資料と規程の照合値を使う。規程の識別子や資料を画面へ返さない。外部算定に内部の規程を適用しない。給与以外の本人申告・実働確認・締めは独立して継続できる。
3. 勤務時間と割増不足は原精度で検査する。不足の解消に丸めの増分を充てない。660 の検証履歴に承認済みの規程と処理段階、総支給原額（1円の36,000,000分の1単位）、処理後の整数円を保持する。新規程での総額発行には明示的な v2 指定が必要。訂正は各版の処理後総額どうしの差を取り、差額とCSVには規程を再適用しない。

## 初期実装時の受入手順
1. ③/②のQ38 actualとは独立して、真正な合成 #231給与契約bindingに①の新用途3つ（提案・独立確定・読取）を#332正規保護発行で準備。過去ordinary caseや真正A/B原本を変更しない独立合成cohortを選択。actual給与計算はしない。法的資料/勤務区分を確認できない場合は入場させず保留。
2. custody が実際に確認した合成の全item資料、明示分類・単位・各根拠、別policy source/basis を指定して private admit。直接seedやruntimeから呼ぶことは禁止。実Web /app/attendance-v2/admin/payroll-item-master 担当一覧→対象案件、明示確認内容を表示。金額/個人の外部資料や生根拠IDは非開示、個別資料は別途custody確認。
3. 真正別人提案/確認、それぞれ同一case UUID、別stage action UUIDのセッション再認証。current mode、role provenance、binding、workspace・期限、legacy label、競合・撤回を再確認して追記。未確定提案がcurrent masterにならないこと、旧・次版・独立監査が保全されること、競合・異契約・同一人物別アカウント・資料不足・失効・再送・撤回を拒否。別読取役の実画面＋private resolverのexact master pinで確認。成否不明時はnative readbackのみ、無条件再送なし。
4. private resolve_attendance_v2_payroll_item_master は独立認可済み後続consumer専用、current complete range/contract/expected master + protected evidence を再照合、null fail closed。返却 master は formalResultReady:false。法定不足検出/算定・正式output直前照合、実際の給与・丸めの採用、N14–18の業務全体はまだ未実証。
5. 新規native境界18件・Web単体・公式3RPC生成型・独立review・通常CI、実Web→DB→readbackが必要。正規 #332 先行、過去source-only合成比較は今回実接続の受入ではない。現段階はsource-only、公式型/実業務/CI未確認、公開を待つ。本番・V2 ON・税社会保険・実給与・外部送信なし。
