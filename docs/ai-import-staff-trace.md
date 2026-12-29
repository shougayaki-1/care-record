# Web AI取込の担当者追跡（#760）

基点 06f93bbd。固定の抽出値、同名の staff-1 と staff-2、版2の下書きで確認。外部AI・DB・実データは不使用。

| 条件 | 期待 | 合成試験の観測 |
| --- | --- | --- |
| 氏名だけで同名 | 個人を確定しない | 名簿先頭の staff-1 が候補。正式担当者には未確定 |
| 名簿に一致なし | 下書き保存を止める | スタッフ未選択で保存できない |
| 候補を staff-1 → staff-2 へ手修正 | 選択したIDを区別できる | buildSavePayload の結果が完全一致。_helpers は氏名のみ、actualStaffs なし |
| 候補IDが staff-2、staff-1 | 複数人の区別 | 最初の有効候補 staff-2 だけが選択され、下書きは上と同一 |
| staff-2 単独、AI出典あり | 未解決なら再確認 | 再読時は未確認の氏名。未選択の送信は保存0。明示確定後 staff-2 だけを送信 |
| 氏名だけの旧下書き、出典なし | 別人へ自動確定しない | 再選択して確定した2名だけを送信 |

送信後の範囲はモック境界まで。save_report_versioned に staff-2 を渡し、成功応答後の本人履歴は report_actual_staffs.staff_id で絞り下書きを除外。authorId は作成者。送信IDから合成した結合行では attributeStatisticsStaff が各IDを分離した。実際の永続化、履歴の返却行、V1統計出力は未確認。

**判断**　最小例は同名2人の候補IDだけを変更して同じ保存値になるケース。候補と正式送信の同一性は保証できない。誤集計の発生は未確定。取込時の候補数とID保持の契約を決め、隔離DBで再読から統計出力まで確認するまで対象の提供判断を保留する。製品変更・通常訪問の追加操作はゼロ。

再現は npm run test:unit -- recordBaselineBoundaries transforms.test.ts statisticsStaffAttribution.test.ts reportResults.test.ts --maxWorkers=1 （4ファイル合格）。
