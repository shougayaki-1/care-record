# 30人の初回締めの計測器 #761

実環境は未計測。[既存の隔離ゲスト実測](../attendance-v2-confirmed-month-close.md)と混ぜない。経路は個票のCloseCasePanelではなく [monthCloseBatch](../../src/app/app/attendance-v2/admin/closing/inbox/month/monthCloseBatch.ts)。V2既定OFFのまま、既存の単体fixture内だけで有効にする。

`CLOSE_TIMING=1 npm run test:unit -- monthCloseBatch.test.tsx --reporter=verbose --silent=false` で出た [匿名JSON行](month-close-761.jsonl) はms単位。事前検査preview、一括確定submit（本人確認proofと確定sealを内包）、結果再読readback。内訳を合計に再加算しない。proofとsealはモックであり通信時間を含まない。各条件1試行、既存単体試験後の同一プロセス、冷起動未計測。計測器の予期しない失敗0/3。分位点や実運用の失敗率は推定しない。

30人中4人を保留し、残り26人の成功応答は通常26、2人目競合25、2人目本人確認中断1。再読時の現在締め済みも各26/25/1。応答と再読は別々の配列で、excludedとnullは対象外、未確認を成功に含めない。中断時の確定は1件のみで再送しない。今後の隔離計測では同じ区間で温冷・試行・失敗理由を分け、承認済みの条件内でのみ分位点を算出する。
