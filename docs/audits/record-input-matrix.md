# 提供記録の入力・送信条件を照合する（#282）

[計測の正本とB282-1〜7](record-input-baseline.md) のうち、通常負荷での送信を対象とする。[X06・A40](../attendance-v2-acceptance-register.md) の未達は維持する。比較対象は同一製品版・同一試験版で実行した、合成訪問3ケース、PCとモバイルエミュレーション、OFF・比較ON・停止の最大18条件。実機、障害試験、下書き、50訂正、別版、再測定は混ぜない。

## オフライン集計

承認済みの隔離試験から得た合成メタデータだけを標準入力で渡す。ブラウザーやDBの起動、外部通信、証跡の取得・変更は行わない。原本、個人情報、資格情報、施設名、生の識別子、URL、任意の文章は入力しない。入力ファイルはGitに置かない。

```sh
node scripts/testing/record-input-matrix.mjs < "$SYNTHETIC_PACKET"
```

- 終了2の `hold` は未測定・条件不一致・不成功などを含む。部分的な計測なら、取得済みのセルだけを渡す。欠けたセルは未測定として表示し、失敗件数には加えない。
- 終了0の `descriptive_only` は全18条件で記述比較が可能という意味に限る。p95悪化の合否、件数の十分性、事業所設定や証跡の真正性を判定しない。旧測定の3起動・5入力を一律の必須数にしない。
- 終了1は形式不正。追加のキー、重複セル、4 MiBを超える入力などを拒否する。エラー時に入力を出力しない。

## 第一段階の合否

2026年12月30日の合意により、同じケース・端末の OFF に対して p95 の増加が **OFF の10%と50msの大きい方を超える** ときだけ再測定する。境界と同じなら許容内。測定は1条件20件以上で、操作数・必須項目の増加は0。環境・版・順序・cold/warm・入力操作を合わせる。件数不足や失敗・結果不明・読戻し未確認は、速度の再測定で解消できない。

```sh
node scripts/testing/record-input-matrix.mjs --stage-one < "$SYNTHETIC_COMPARISON"
```

入力は `{ "first": 初回パケット, "repeat": null }`。終了3の `remeasure` になった場合だけ、超えた条件と対になる OFF を同じ件数で1回ずつ再測定し、そのパケットを `repeat` に指定する。初回は保持し、再測定の OFF との比較で再び超えたら終了2の `hold` とする。全条件が成立すれば終了0の `pass`。旧版との比較、実機、承認、集計遅延時の確認は別証跡とする。

## 入力契約

[合成テストのfixture](../../scripts/ci/record-input-matrix.test.mjs) は形式を示すための架空の値であり、測定実績ではない。各表のキーは省略不可。少数の既存 `schemaVersion: 2` 添付だけでは、モード・必須集合・読戻しなどを証明できない。後付けで値を補わない。

| パケットのキー | 内容 |
|---|---|
| `version`, `dataset`, `timezone` | 数値1、`synthetic-local`、`Asia/Tokyo` 固定 |
| `productCommit`, `productTree`, `testCommit` | 実際に実行した製品コミット、製品ツリー、試験コミット。小文字16進40桁 |
| `runnerHash` | 全セルに共通する隔離環境・ランナー・OS・マイグレーション・公式型・Node/Supabase・通信遮断・試験計画の固定記録のSHA-256。以下のHashも小文字16進64桁 |
| `cells` | 下表の配列。同一ケース・端末・モードの組は一度だけ。異なるrunnerや版を同じパケットに入れない |

| セルのキー | 内容 |
|---|---|
| `scenario`, `device`, `mode` | `standard` / `direct` / `allowance_shortfall`、`desktop` / `mobile_emulation`、`off` / `comparison` / `stopped` |
| `fixtureHash`, `environmentHash` | ケースごとに異なる固定fixture（役割・テンプレート・必須項目の別名表・原本・版・期待値）のハッシュと、端末ごとに異なる固定環境（端末設定・ブラウザー・viewport・操作方式）のハッシュ。同じケースでは両端末・全モードで前者を揃え、同じ端末では全ケース・全モードで後者を揃える |
| `fixtureVerified`, `modeVerified` | 真偽値。正規fixtureの確認、#285のモード・世代・権限と製品フラグの読戻しを別々に記録。直行直帰は経路の一次情報、枠不足はX01条件と90分を短縮せず保存・提出した証跡が必要。精算0や環境変数だけでは確認済みにしない |
| `samples` | 実施順の配列。先頭、失敗、結果不明、再試行を残す。OFFと比較するときは同じ順番で同じ入力条件を対応付ける |

| 試行のキー | 内容 |
|---|---|
| `phase`, `result`, `retry` | 事前定義した `cold` / `warm`、結果 `ok` / `failed` / `conflict` / `timeout` / `unknown`、再試行かどうかの真偽値 |
| `requiredFields` | 必須項目集合を表す重複なしの別名配列。F1〜F999999。同一の項目に別の番号を振り直さない |
| `activations`, `confirmations`, `scriptedFieldFills` | クリックまたはタップ数、うち確認操作の数、自動入力数。各試行をOFFの同じ位置の試行と照合する |
| `scriptedInputMs`, `confirmToSuccessMs` | 開始日時が編集可能になってから自動入力完了まで、確認操作開始から今回の成功通知まで。保存時間は成功時以外null。人の入力時間ではない |
| `verifiedWrite` | 一覧帰着・対象の保存内容・元版・業務監査を別途確認できた場合だけtrue |
| `v2Actions`, `v2Rpcs`, `v2Receipts` | 当該操作によるV2のAction・RPC・新規受付記録数。OFFは全て0が必要。計測不能を0で埋めない |

計数と時間は0以上の安全な整数。失敗時のみ未取得の数値・必須項目集合にnullを使用できる。必須集合の置換、各操作数の違い、cold/warm順・件数の違い、未確認や不成功・再試行がある場合、その比較の差分はnullにする。同じケース・端末のOFFが未確認なら比較ON・停止の差分も保留する。

各セルの全試行とcold/warm別に、成否件数・再試行数・必須数と操作数の範囲・成功群の自動入力と送信時間のnearest-rank p50/p95を出す。差は当該モードのp95から同条件OFFのp95を引いたミリ秒。悪化時は元の証跡を残し、未確認事項の解消後に同じ条件で再計測する。切戻しは本集計ツールとテスト、説明、専用Preview除外を含む差分の取消のみ。

## 固定した基準版と別の製品版を比較する（B282-7）

従来の集計は同じ製品版内の各モードとOFFの比較。基準版を固定した後に#283/#311で別製品版を検討する際は、次の任意モードで基準版の原本を上書きせず比較できる。各パケットは上記の形式を維持し、外側のJSONは `baseline` と `candidate` の2キーのみとする。両版の合成証跡を包んだ4 MiB以下のファイルを標準入力に渡す。

```sh
node scripts/testing/record-input-matrix.mjs --compare-versions < "$SYNTHETIC_VERSION_PAIR"
```

- 異なるproductCommit・productTree、同一testCommit・runnerHashが必要。実行条件が同一であることを別途確認したハッシュだけを使う。ハッシュの一致だけで真正性や同一条件を証明しない。
- 3ケース×2端末×3モードの各セルを同じキーで対応付け、両パケットのセル検証を維持する。fixture、端末環境、試行順、件数、cold/warm、必須項目集合（同数でも入替不可）、起動・確認・fill数が違うと、時間差は出さない。一方のOFFが不明、失敗、再試行、書込未確認である場合も同じ扱い。
- `comparableCells` / `totalCells` は比較可能なセル数で、受入率ではない。`baseline` と `candidate` に両版の件数、失敗、分布、保留理由を残し、`deltaFromBaseline` には同セル全体の候補版−基準版のp95（自動入力、確認→成功）をmsで出す。 `deltaByPhase` はcold/warm別。該当試行がない層はnull。全体の差が小さくても片方の層の悪化を見落とさない。
- 比較可能でも終了0の `descriptive_only` のみ。正式な時間悪化幅、反復回数、採否は未確定。18条件が揃わない場合は終了2、一致しないセルや無効入力の説明を保全して同条件で再測定する。

これは既存の合成計測値の比較ツールであり、製品処理やE2E起動、DB接続、実運用の性能計測を追加しない。旧証跡を形式だけ整えて測定済みとすることもない。

## 2026年12月30日 第一段階の専用E2E

通常のE2Eからは発見されない [専用設定](../../playwright.stage-one.config.ts) を使う。対象は新しい使い捨てVM内のローカルSupabaseだけ。既存の組織や開発用DBを指定しない。外部連携とAI取込を無効にし、通常の [ローカルランナー](../../scripts/e2e/run-local.mjs) と同じURL書換え・ビルド条件を使う。既存サーバーは再利用しない。DBに対する追加は対象の合成組織に限り、#285の [既存のDB試験](../../supabase/tests/attendance_v2_scoped_setting_versions.test.sql) と同じ初期状態・本人閲覧許可、別枠試験での #455 の比較用受付。招待・登録・提供記録と一括承認はWebの通常操作で、登録担当と提供担当は別アカウントとする。

- `MATRIX_AUTHORIZED=synthetic-stage-one` と専用の `MATRIX_PROJECT`、`MATRIX_WORKDIR`、新規の `MATRIX_OUTPUT` と各起動専用の `MATRIX_COUNTERS` が必要。Dockerは一時領域にある検証用ゲストのソケットだけを許す。日時は `MATRIX_MONTH=2026-12` の1〜20日の連続した20訪問、Asia/Tokyo。毎回新しい2人の組織を画面で準備し、サーバーを起動し直す。
- `MATRIX_SCENARIO` は standard、direct、allowance_shortfall。`MATRIX_MODE` は off、comparison、stopped。画面取得前に実際の組織・所属・名簿と本人閲覧許可を照合する。補助スイッチ `CARE_RECORD_ATTENDANCE_V2_ENABLED` はOFFで false、比較・通常停止で true。新規組織と担当・利用者・権限を用意した直後の1件目を cold、同じ組織での2〜20件目を warm とする。端末は chromium と mobile-chrome を指定する。1回につき1条件のみ。
- 例の実行コマンドは `npx --no-install playwright test --config=playwright.stage-one.config.ts --project=chromium --workers=1 --retries=0`。計測結果を別のディレクトリに保全し、同じ出力ファイルへの上書きは拒否する。結果不明の操作を再送しない。
- [合成台帳](../../tests/stage-one/ledger.ts) の経路は出発地・訪問先・帰着地で区別する。直行直帰は自宅→訪問先→自宅。X01 は各訪問に独立した残枠60分、承認請求60分、消費60分、事業所負担30分、提供終了後の別記録15分を用意する。提供時間や精算額から経路や請求を推測しない。提供担当と異なる承認者を台帳に結び、送信時の実版と、承認者が画面で一括承認した後の同じ保存版を検査する。承認するのは合成提供記録。経路・請求・枠は合意済みの検証用入力で、外部正本の認証・請求の承認操作は含まない。
- 対象はテンプレートの追加必須がない1担当の記録。必須条件は有効な開始・終了日時、担当者、サービス提供、担当者別の有効な精算額。移動時間は任意で入力する。画面の送信確認から成功通知までを測る。照合処理と一覧への復帰はこの区間外。送信結果は保存版・本人・担当・組織・日時・入力値・同じセッションの業務監査で検証する。
- V2の呼出しは当該操作中のブラウザーの Action とRPC、テストサーバーの送信RPC、同じ組織の実働・依存・設定・出典変更の受領差を確認する。アクション名・送信RPCはV1保存の観測を必須にする。識別子・本文・パス・認証情報は出力しない。
- 別枠の `MATRIX_DRAFT_QUEUE=true` は通常例の下書きと提出。比較側は #455 の時間の取得中断と給与の一時失敗を保ったまま20件を保存し、再取得後に両受付の観測完了を確認する。比較用の受付には締め・給与候補は作らない。正式モードの締め済み合成例と50訂正は [別の照合](../attendance-v2-trusted-recalculation-writer.md) とする。

台帳の単体検査は `node --import tsx --test tests/stage-one/ledger-check.ts scripts/ci/record-input-matrix.test.mjs`。
