# #288 複数事業所の実働比較と承認版の保全

[親Issue #281](https://github.com/shougayaki-1/care-record/issues/281) の A03・A19 に関する追補。基点は `852371de`。合成データを対象とし、既存事業所は既定OFFを維持する。

使用者と職員が一致する2事業所の承認版を照合し、各事業所の根拠を残して実働を通算する。5時間＋4時間で実働9時間、日8時間の合成規則で日超1時間。08〜13時と11〜16時は各300分を保ち、重なる120分を1回だけ数えて実働480分。

## 確認範囲

合成サーバー試験で訂正・再承認・失効・監査失敗を照合。DBでは手入力用の集計関数、根拠不足時の保留、直接実行の拒否と履歴保全を検査。

`npm run test:unit -- actual-source readAccess identityCanonical`

隔離DBでは `supabase/tests/attendance_v2_multi_office_comparison.test.sql` と `supabase/tests/security_hardening.test.sql` を実行する。新規テーブルは private で RLS を強制し、ランタイムロールに直接実行権限を与えない。既存の permissions.ts に新しい業務権限は追加しない。

## 月締め画面への接続

専用ローカル環境で次を実行する。通常の記録入力は変更しない。

```sh
CARE_RECORD_ATTENDANCE_V2_ENABLED=true npm run test:e2e -- tests/attendance-multi-office.spec.ts tests/record-ui.spec.ts
```

[合成データ](../scripts/testing/attendance-v2-multi-office.psql) は既存の月締め試験の配属・権限を再利用し、2事業所の手入力申告と承認を2日分登録する。DBが全配属の原本を再読して通算版と監査を保存する。担当者は通常の画面から登録・ログインし、担当の月締め案件を開く。案件だけでは通算を表示しない。別途、案件と結果版を限定した閲覧許可がある間だけ、日付と実働秒数を返す。PCとモバイルで9時間と8時間、読取監査、許可取消後の非表示を確認した。

## 残る確認と切戻し

許可と原申告・承認は専用DBの合成データ。#510 の決裁画面からの許可発行、変更時の自動再計算、訪問・日またぎ、規程に基づく日超と配賦は未接続。専用許可を取り消すと次の読取で非表示になる。MCPへの付与はない。

この差分では通常の提供記録入力、正式な支給・請求、既存の締め処理を変更しない。切戻し時は比較処理の呼出を停止し、既存の申告・提出を維持する。適用済みの履歴や監査を削除しない。
