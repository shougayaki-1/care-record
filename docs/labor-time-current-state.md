# 労働時間管理：現行実装と未決事項（#100）

対象: [main `217fd7f`](https://github.com/shougayaki-1/care-record/commit/217fd7f98675f405159a69c8c330750cc61a55d7)。[Issue #100](https://github.com/shougayaki-1/care-record/issues/100) の旧計画は歴史資料として保持する。この文書はコード照合であり、給与・就業規則の承認、法令適合判定、実環境での動作確認ではない。

現行の提供範囲は、事業所別の割増ルール設定と、月次のスタッフ別予定・実績の対象時間表示・CSV。これを勤怠実績の確定、給与計算、休日判定、修正承認まで対応済みとはみなさない。

## 旧A1〜A4との対応

| 旧計画 | 現行の根拠と判定 | 未確認・未対応 |
| --- | --- | --- |
| A1: DB migration | **既存・方式変更。** [現行初期スキーマ](../supabase/migrations/20260630235959_init.sql) の `labor_premium_types` に事業所分離、順序、種別、日週閾値、変形週/月設定、RLSがある。[設定のRLS・作成RPC](../supabase/migrations/20260716000007_release_readiness_foundation.sql) と [現行ACL調整](../supabase/migrations/20260716000018_normalize_hosted_acl.sql) を参照。旧SQLを再適用しない。 | [旧seed](../supabase/migrations/old/202606250002_labor_premium_types.sql) は履歴。現行の新規事業所で標準2種が常に投入されることは今回立証していない。必要なら空DBで初期データと事業所境界を個別検証する。 |
| A2: 計算・テスト | **既存・差分あり。** [共有計算](../supabase/functions/_shared/labor-premium.ts) を [Web側](../src/utils/laborPremium.ts) が再エクスポート。[既存unit](../src/utils/laborPremium.test.ts) に深夜、日閾値、変形、予定/実績の代表ケースがある。 | 期間全体の超過の再加算は [#241](https://github.com/shougayaki-1/care-record/issues/241) で個別修正。下記の給与・勤怠仕様はその修正と分ける。 |
| A3: Server Actions・設定画面 | **既存・方式変更。** [Actions](../src/app/actions/laborPremium.ts) は参照・作成・編集・無効化。[設定画面](../src/app/app/settings/page.tsx) から [労働時間ルールUI](../src/components/settings/LaborPremiumSettings.tsx) を利用。現行はセッション付きDBと事業所管理権限を使い、旧計画の汎用管理クライアントは移植しない。 | 範囲・組合せの入力検証、更新0件の明示、監査や履歴の要件を確認してから小さく追加する。今回、操作権限・DB境界の試験は変更や再実行をしていない。 |
| A4: 統計・CSV | **既存・範囲限定。** [統計画面](../src/app/app/statistics/page.tsx) と [共有集計・CSV](../supabase/functions/_shared/statistics-aggregation.ts) は予定・実績・差異の対象時間を扱う。[集計unit](../src/utils/statisticsAggregation.test.ts) に月の切り詰め、予定/実績、CSVの代表例。 | 割増集計は切り詰めたシフト/提供記録区間を使う。提供記録のサービス・移動時間、内勤実績と同じ定義ではない。現行集計が表示名でまとめている箇所があり、同名者を区別する勤務台帳とは扱わない。金額や確定勤怠は別仕様。 |

## 決める順番

1. **対象業務・実績の正本。** 予定、提供記録、実績、内勤、移動、休憩のどれを含めるか。記録と勤怠が食い違う場合の優先、職員IDでの帰属、訂正・承認履歴の必要性を決める。
2. **期間の定義。** 事業所のタイムゾーン、日/週/月の境界、日跨ぎ・月跨ぎの分割、月表示にまたがる週の取得範囲を決める。現行コードは統計月をJSTで絞り、割増集計の日/月キーはUTC・週キーは実行環境のローカル暦を使う。現状を仕様承認済みとしない。
3. **算定規則。** 休憩、実際の重複勤務、端数、日・週とその他の割増の重なり、雇用区分・変形・休日の扱い。固定値を法令や就業規則の根拠にせず、事業所と必要に応じ専門家が確認する。#241 の集計重複と、特定の複数記録を勤務実績として合算するかは別問題。
4. **機能追加は決定済みの差分だけ。** 対象ごとに合成データで、計算境界のunit、別事業所拒否/更新0件のDB・Action、設定変更〜統計/CSVに出る値を必要なレイヤーで確認する。旧計画の一括再実装や既存DBへの直接変更はしない。

#100 を閉じる判断は、上の未決事項を「現行範囲のまま」「後続対応」「今回対象外」のいずれかに振り分け、必要な後続Issueへ受け入れ条件とともに引き継いでから。旧ブランチ削除は [#102](https://github.com/shougayaki-1/care-record/issues/102) の別承認とする。
