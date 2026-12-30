# #330 通常表示と連続CSV出力（Draft）

基点 f1aa3e3942b3169957d3d4b614776362a539c628。#408・#432、#412を含む#428の[既存比較](statistics-snapshot-330.md)を再利用。StatisticsPage の既存テストで表示確定時に aggregateStatisticsForDisplay の実行を確認し、同じスタッフ別CSVを2回出力した後も回数が増えないことを追加検査。getStatisticsData は計1回、ファイル名・BOM込み内容は2回とも期待値と一致。URL解放も維持。

npm run test:unit -- src/app/app/statistics/ src/app/actions/statistics.test.ts src/lib/statistics/ src/utils/statisticsAggregation.test.ts で7ファイル102件成功。月・事業所の遅延応答、タブ切替中の出力抑止も対象。既存の内勤1件の投影比較は未圧縮JSON 1005→221 bytes、データ読取4→4回。実通信量や速度の改善率は未測定。

画面とCSVは確定済み集計を共有。複数読取のDB時点一致は[比較候補](statistics-atomic-comparison-330.md)のまま保証外。#278・#279・#280・#283 の統合結果と従来出力の最終照合は別途必要。実ブラウザ、実DB、権限検証は未実施。製品差分なし。切戻しはテスト追加4行と本文書のみ。
