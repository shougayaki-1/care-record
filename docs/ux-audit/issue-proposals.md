# Issue候補（起票はしていません）

2026-12-22 JST、Open/Closedをキーワードと既知Issue番号で照合。「見つからなかった」はGitHub検索の範囲内で、新規起票前に再確認します。既存のコード修正、計画だけのIssue、今回のUI追加案は同一扱いにしません。

| 提案 | 扱い | 重複・分離の判断 |
| --- | --- | --- |
| 統計の取得失敗でも選択を保持（R-01） | [#512](https://github.com/shougayaki-1/care-record/issues/512)／[Draft #516](https://github.com/shougayaki-1/care-record/pull/516)の受入へ。新規不要。 | [#330](https://github.com/shougayaki-1/care-record/issues/330)の取得軽量化/スナップショットと干渉させない。 |
| 390px以下でバックアップの詳細操作を提供（R-02） | 新規Issue候補を1つ。 | 「キーボード バックアップ」で一致なし。#150–152の監査運用や復元とは別。必要な変更は実カードの明示操作と復帰だけ。 |
| メニューの開閉と現在地を意味付け（R-03） | 新規Issue候補を1つ。 | ナビ検索で認証復旧 [#29](https://github.com/shougayaki-1/care-record/issues/29) は見つかったが同一でない。UI配色を扱った [#232](https://github.com/shougayaki-1/care-record/issues/232)・[#234](https://github.com/shougayaki-1/care-record/issues/234) は再開しない。 |
| 非同期・エラー・空の共通語彙（R-04） | 基盤Issue候補。 | [#328](https://github.com/shougayaki-1/care-record/issues/328)・[#329](https://github.com/shougayaki-1/care-record/issues/329)の取得／表示改善に反映できる部分と、共通状態の規約・試験だけを分ける。 |
| 提供記録の注意の整理（R-06） | [#282](https://github.com/shougayaki-1/care-record/issues/282)・[#327](https://github.com/shougayaki-1/care-record/issues/327)に受入追記候補。 | #523に入った出典改善は重ねない。通常の入力・操作数の上限は維持。 |
| 比較・本人・訂正・締め前（R-08–R-10） | [#283](https://github.com/shougayaki-1/care-record/issues/283)、[#306](https://github.com/shougayaki-1/care-record/issues/306)、[#294](https://github.com/shougayaki-1/care-record/issues/294)、[#291](https://github.com/shougayaki-1/care-record/issues/291)、[#292](https://github.com/shougayaki-1/care-record/issues/292) の開発中受入へ。 | 未マージの画面を稼働済み障害として登録しない。版・権限の固定とUIの整備を分ける。 |
| 設定の出典と保留の視認（R-11） | [#284](https://github.com/shougayaki-1/care-record/issues/284) の既存読み取り候補へ。 | [#509](https://github.com/shougayaki-1/care-record/issues/509) は計画範囲。正式版の再構成・給与の実装を自動で開始しない。 |

新規候補を実際に立てる場合、主対象、再現、同一条件での前後比較、成功条件、既存契約・権限の不変、未確認を一件ずつ記載します。
