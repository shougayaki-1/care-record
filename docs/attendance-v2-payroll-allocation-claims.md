# #303 — 訪問・距離・実費の本人提出・独立確認（450/451）
## 目的
支給額の根拠を推測しない。V1 `report_values.data.travel_expenses` はスタッフ別交通費申告・既定値であり、旧距離マスター（20260924 migrationで歴史専用）やV1提供記録承認、visit dutyの実働承認は、手当支給資格・実距離・実費精算・法的分類の独立確認ではない。現行401/422の固定額判定、通常提供記録、給与、CSV/API/正式出力を変更しない。

今回の初期受入は**真正な確定済み訪問日の一つの経済項目**、別の正規保護受付・原本と、本人提出→別人の独立確認。支給額算定、単価換算、正式給与・支払、外部送信、請求・精算台帳との結合はしない。対象は明示的な訪問手当の件数（正本で同定した1件について0/1）、距離（km、原本の精度を保持した小数6桁以内）、実費（円、小数6桁以内）のみ。上限を超える値・原本より粗い精度・他の方式は勝手に丸めず別工程。距離の賃金/経費区分は361の確認済み品目、実費はexpenseのみ。表示は原精度の文字列で、数量と金額を相互変換しない。日付は過去の真正な訪問、給与契約はその日を含む月全体の正本を確認する。実事業所の単価/金額等は運用で確認する。
## 保護受付と公開範囲
1. ①440の#330/#233に基づく dedicated `payroll-allocation-submit-own` / `payroll-allocation-view-own` / `payroll-allocation-confirm` / `payroll-allocation-read` の正規付与。本人と別人を同一アカウント・氏名ではなくcanonical personで区別。別の#231 payroll binding/contractを同じorg/employer/office/worker/assignment/employmentで証明、361の現行独立確認済みmaster（同一月、itemId/economicKey/valuationUnit/kind/label）に結ぶ。給与の計算権限や他の職員の金額閲覧は付与しない。360算定元選択の欠損だけを理由に数量/経費原本を止めない（支給額の確定自体なし）。
2. ②の390–393の真正V1 source/approvalと訪問日の本人実働の独立確認済み・exact source pinが前提。保護管理者は実際の原本から単一のcanonical occurrence・economic claim・対象品目の資格、実際の規程、独立確認資料の識別子・fingerprintを別途確認し、private `admit_attendance_v2_allocation_claim` で受付する。reportIdはその原本に属する真正確定済み1件を照合するため、ブラウザの自由入力にはしない。実務上同じ訪問が複数の報告に分かれる場合も、原本管理者がcanonical occurrenceと経済項目を明示し、report数を支給件数として自動判定しない。保護資料/領収書の保全作業が未実施なら受付不可。V1既存記録の操作数追加なし。
3. economic claim、occurrence+item、report+itemの根予約を永久保全。原本・規程・独立証拠は別資料ID、fingerprintは当該経済項目の保護根拠に対応。提出は保護受付から30分内、独立確認は同じ現役付与・原本が有効な間に別担当者が実施（日をまたぐ時は再サインイン/再認証）。受付期限を超えた場合もデータを再利用して勝手に確定しない。
4. 既定OFF `CARE_RECORD_ATTENDANCE_V2_ENABLED` と専用 `CARE_RECORD_ATTENDANCE_V2_ALLOCATION_CLAIM_ENABLED` 両方trueの場合だけ、現在workspace/sessionの専用案件入口→本人による値の入力と決定固有再認証→別本人の独立確認/返戻と決定固有再認証→本人専用/確認済み限定読取。確認時は保護資料・規程と提出値を別途照合し、ブラウザに領収画像・利用者ID・内部原本ID/hashを表示しない。確認者は値を編集できない。返戻後または訂正は管理者の新しい保護受付（同一経済根・旧版保全）を必要とし、元提出・確認をUPDATEしない。古い受付は現行候補として読まない。独立確認済み読取には現行のview-ownまたは別のread関係が必要。確認が済んだからといって確認者に恒久読取は与えない。
5. source/master/worker/mode/権限が変化した場合はcurrentの候補を隠して、withdraw/correctを保護経路で確認。原本・前版・監査保全、元給与/CSVを変更しない。公開RPCはcase read/list/actのみ（authenticatedに限定）、private RLS FORCE、台帳直アクセスなし、MCP/サービスロール/anon拒否。監査はactor/action/case/session/refとverificationOnly/モードのみ、数量・金額・資料内容は保存しない。
6. Webはnativeの許可・期限・selected workspaceを二度読み、決定固有再認証の前後に同一case/値/版を照合し、一回だけ送信。結果不明は再送せず読戻し。rootは同じcurrent workspace/期限/専用入口の固定リンクだけを表示し、案件の存在/ID/件数/金額は他の用途権限に開示しない。公式DB型は隔離native適用後の生成結果でのみ更新する。現在の境界は新3RPCの正確な名称と入力だけを限定型で扱い、返り値はstrict Zod検証までunknown。
## 次の真正合成業務受入（未実施）
- ①付与・②visit duty・給与契約/masterの真正な現行正本を用意した専用隔離cohortで、保護管理者が合成原本の独立照合後に受付。明示的なvisit 1件/距離（原精度）/同一tripの別経済項目である駐車実費をそれぞれ受付。root→本人提出（含0）→別人の確認（返戻を含む別ケース）→本人と確認済み限定読取で同じ値・現行版・監査の独立 actor/session/refを確認。
- 同一経済項目の別classification/報告への再登録、旧版、重複申請、未知/0の混同、他職員/組織/期間/同一person別account、grant失効、source/master修正と再締め、取得直前/再認証後の版変化、提出/確認の再送、根拠不明、旧距離再利用の拒否。保護管理者は原本の一部だけを別のsourceとして登録しない。元V1/給与/監査/正式出力台帳不変。
- 例：正規原本が明示した10km、駐車費500円と、訪問2つの別occurrenceの根拠を独立確認して読戻す。次工程は確認済み規程/単価を別証拠として正確に結合（10×20+500=700円は費用候補例、支払ではない）。正式給与、割増基礎・充当・併給の適用、丸めや法律未確定事項、費用/給与出力の正式採用、外部正式算定/支払は保留。
- 今回の合成テストはUI/adapter契約、OFF、別人用途、原精度、再認証と再照合、nativeの構造/否定を準備するだけ。**Native migration適用・公式生成型・真正原本/権限・実ブラウザの一貫業務受入は未実施**。個別の事業所設定を推測又は実在職員データで試験しない。
