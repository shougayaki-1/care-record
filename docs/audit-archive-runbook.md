# 監査アーカイブ B（#150）

実装基点: origin/main `d20a3f2e1151f6369f2ea3b40d7aeb97ee6b884a`。
依存: #149 の `20261024000001_audit_v2_foundation.sql`。依存が main に未統合の場合、この PR は draft とし、B 単独の migration 適用・配備はしない。
設計正本は [監査設計 §4](audit-chain-verification-design.md)。準拠・WORM・本番稼働をこの実装だけで確認済みにしない。

## 配備と有効化

1. A の準備 schema の適用・配備と旧アプリ互換を確認する。B の migration は追加のみで、監査イベントや v1 trigger/default は変更しない。shared/production への適用は手動承認の対象。
2. 新しい環境別10年監査 bucket を実確認する。`GCS_AUDIT_BUCKET` は名前に `-staging-` または `-production-` を含める。既存の `care-record-archive-7y` 等は `GCS_AUDIT_LEGACY_BUCKET` として区別し、既存 object・generation・lock・保持期間を維持する。移動・削除・保持短縮はしない。
3. operator が `control/<environment>/preparation.json` を create-only で発行し、name/generation/SHA-256/size を DB 外の環境設定 `AUDIT_CONTROL_*` に固定する。DB に提示された切替IDや GENESIS を設定へ自動転記しない。前の control と承認記録も保管する。
4. B の配備切替は、既存 Cron の停止・in-flight drain・新設定投入を計画して別途承認する。本 PR は `vercel.json`、稼働中 Cron、secret、IAM、bucket を変更しない。新ルート `/api/cron/archive-audit-v2` は未設定では503で停止する。既存 `/api/cron/archive-audit` と `vercel.json` の旧日次jobは配備後も維持する。Gの承認済み切替時に旧jobを停止・drainし、設定/準備control固定後の新endpointへ接続する。新旧を同時に正式publisherとして運用しない。旧日時 checkpoint や HMAC 受信結果を新系列の receipt に使わない。
5. 準備段階は `AUDIT_ARCHIVE_MODE=inventory`。v1 を毎回全量 snapshot として保全し、NULL hash/global を含める。遅れて commit した過去日時の v1 は次回の全量取得に含む。完了 receipt は `kind=inventory`、HTTP 202/`ok:false` で、確定 baseline・v2 完全保存とは扱わない。
6. G の切替後も inventory mode で **全 v1** の収集を完了する。この mode は同居する v2 を正式系列へ発行しない。固定した v1 集合、全旧 export/generation、件数・差異・未解決異常を照合し、G で baseline を承認する。切替前の receipt を、後から承認なしに確定済み扱いしない。
7. G が発行した baseline/control の receipt を別権限で固定し、`AUDIT_ARCHIVE_MODE=v2` にする。baseline と参照 inventory receipt の v1 count/digest が異なる場合は停止。確定済み v1 の DB 全行再照合は週次 C で実施する。新切替ID・GENESIS を自動採用しない。新 control は前 control を参照する承認済み更新として管理する。
8. Staging で下記の非本番実試験後、Production の設定・配備を別途承認する。週次検証と提供チェックの完了は後続 C の証跡が揃うまで変更しない。

準備 control の JSON（値は合成例。実行時には環境専用の正確な receipt を設定する）:

```json
{"schema":"audit-control:1","environment":"staging","cutoverId":"pre-cutover","baselineFinalized":false,"baseline":null,"monitoringStartedAt":"2026-10-25T00:00:00.000Z"}
```

G の baseline object は `control/<environment>/` 配下に置く。形式は `audit-baseline:1`、environment、cutoverId、v1Count（10進文字列）、v1Digest（下記全量 digest）、inventoryReceipt（B の `kind=inventory` manifest の name/generation/size/digest）、`historicalVerdict:"unresolved"`。既知の v1 異常を合格に変換しない。G の control は同じ切替ID、`baselineFinalized:true` と baseline object の receipt を持つ。G が全旧 object との照合と切替境界を確定したことを確認してから投入する。

## 保管契約と復旧

- `begin_audit_archive(positions, include_v1)` は単一 SQL statement の同一 snapshot で全 scope/head と未保存行を private table に固定する。v2 の下限は外部の正式系列から復元した連番のみを使い、DB cache を採用しない。v1/v2 の canonical inventory を DB 側で UTF-8/base64 化し、全ページを `(kind, scope, sequence, id)` の keyset で取得する。v2 は scope/sequence 順。日時順を連番の代替にしない。run の対象は処理自身の `audit.archive` を含めて伸ばさない。
- v1準備は全量、baseline確定後は未保存v2だけを snapshot に保持する。確定後の v1 は G の immutable baseline を参照し、日次に全量複製しない。既存保全範囲の全行照合は週次 C の責務。自動物理削除はしない。新規監査量・中断run・scope/headの増加量を容量安全弁と照合して運用する。SQL timeout で部分 snapshot は commit されない。
- inventory schema `audit-inventory:2` は固定配列。id、event_id、organization_id、actor_id、action_type、resource_type、resource_id、outcome、request_id、session_id、reason、UTC小数6桁created_at、details、ip_hash、user_agent、previous_hash、event_hash、integrity_version、chain_scope、chain_sequence文字列、chain_cutover_id をこの順で保護する。v1 の歴史的 hash を再計算・再付与しない。
- v1 全量 digest は初期値 SHA256(empty) から、SQL の scope/id 順に `SHA256(previous digest の32 bytes || [id, SHA256(raw inventory bytes)] の compact JSON UTF-8 bytes)` を反復する。canonical bytes 自体を chunk に保存し、日時や JSON の再 serialize で hash を置換しない。v2 の hash は A の canonical bytes に対して検算する。
- chunk は `archive/<environment>/<cutover-id>/chunks/<SHA256>.json`。manifest は `archive/<environment>/<cutover-id>/manifests/<ordinal>.json`。ordinal は1から連続する10進文字列。前 manifest の digest と chunk の generation/size/digest を格納する。chunk 自体にも全行inventory・scope/head・範囲がある。manifest 発行が commit 点。
- 作成は `ifGenerationMatch=0`。412/応答喪失では generation 指定で読み直す。同一 chunk は再利用し、異なる chunk は停止。固定名 manifest の勝者が異なる場合は勝者を検算し、未保存の範囲を再計画する。敗者の孤立 chunk は残すが成功件数に数えない。
- 起動時に manifest prefix を list し、欠番を拒否する。連続系列をすべて generation 指定で検算・再生して進捗を復元する。manifest 内の run ID・返却済み cursor・累積 v1 digest/count・固定 head から中断 run を再開し、予算切れのたびに v1 の先頭へ戻らない。DB の progress cache は読み出し下限や ordinal の正本に使わない。manifest 後に DB 更新が失敗しても次 run は外部系列から復旧する。
- receipt 欠落・別generation・digest差異・scope消失・復元DBの古い head・連番の改変は非成功。外部に合わせて DB を自動修復したり、DB に合わせて外部系列を巻き戻したりしない。事故記録と承認済み復旧手順へ接続する。
- 行/件数/ordinal/generation は10進文字列、演算は BigInt。DBページは最大500行かつ512KiB（全JSONB）、アプリ/GCSは全 response 1MiB。大きすぎる単一行は失敗し、飛ばさない。cursor は最後に返した行だけを指す。
- API は CRON_SECRET 必須、環境不一致は読出し前に拒否。全結果 `private, no-store`。raw例外、組織/event識別子、canonical bytes を通常ログや response に出さない。通常業務の認可や RLS を変更しない。

本番専用WIFは既定OFF。専用Vercel writerの配備、監視、時間制限の稼働条件は
[専用writerの手順](audit-dedicated-writer.md)で確認する。これらを圧縮opt-inの承認で代用しない。

### V2 chunk の可逆圧縮（既定OFF・環境別承認）

- 旧 `.json` と `<SHA256>.json.gz` を同じ manifest 系列から混在読取する。拡張子で形式を指定する。圧縮 chunk の SHA-256・size は**保管された圧縮バイト列**に対する値で、展開前に generation・size・digest を照合する。展開前・後とも 1 MiB 上限を維持し、展開エラーは非成功。manifest / control、全 event、canonical inventory、行の hash/連番、受領規則、10年保持期間は変更しない。
- gzip は GCS で `Content-Type: application/gzip` の不透明なファイルとして扱い、`Content-Encoding` は設定しない。取得は `Accept-Encoding: identity` を使い、GCS や HTTP による透過展開を受け付けない。圧縮の方が小さい場合のみ選択する。既存 object の上書き・再圧縮・削除はしない。
- 対象環境では先に日次・health・週次・operator/復元・独立端末を互換読取版へ揃える。非本番で圧縮経路を検証し、本番側は既定 JSON で V2 の実イベントを1件以上保全し、初回完全 receipt を独立照合する。空の receipt は起動条件に含めない。運用者が環境・切替ID・読取互換・非本番の結果を承認した後に、その環境の writer へ `AUDIT_ARCHIVE_CHUNK_FORMAT=gzip` と `AUDIT_ARCHIVE_GZIP_APPROVED_CUTOVER_ID=<承認済みの切替UUID>` を設定する。クエリ・リクエストヘッダでは変更できない。固定済みの control/baseline の切替でのみ使え、publisher は同系列から実イベントを含む JSON chunk と、同じ run ID の確定済み完全 V2 receipt を再生・検算できない限り圧縮モードの snapshot を起動しない。圧縮中に V1 が1件でも混在したページは object 作成前に拒否し、V1 が残る中断 snapshot は読み書きを再開しない。切替前の v1 inventory と旧 export の照合用ファイルは従来どおり JSON。
- `gzip` の設定やジョブの 200 だけでは圧縮書き込み成功ではない。manifest に確定した実際の `.json.gz` object の generation・圧縮 size/digest を別権限で確認し、独立読戻し・展開・canonical 照合・復元条件を記録する。空の run や、圧縮しても小さくならず JSON を保存した run を圧縮成功に数えない。health と週次の読出しは writer 設定に依存しない。再停止時は `AUDIT_ARCHIVE_CHUNK_FORMAT=json` または設定を外す。gzip を書き始めた後に、gzip 未対応の読取版へ戻してはならない。

## 旧 schema export の照合

保管管理者が旧7年 bucket の **全 generation** と新 inventory chunk を generation 固定で非公開の作業場所へ取得する。各旧 JSON は `schemaVersion:1` を確認する。

```sh
node scripts/audit/legacy-compare.mjs private-chunk.json private-legacy-export.json private-report.json
node --test scripts/audit/*.test.mjs
```

このツールは旧 schema に存在した18列を比較し、旧列欠落・差異・重複・当該exportに不在の行・当該chunkに不在の行を件数で記録する。A の新3列不在は不一致にせず、過去に証明されていない列として残す。数値を丸めず、UTCのマイクロ秒を保つ。未記録列の一致を推測しない。報告は create-only/private mode。全 object/chunk の組合せを集計してから、未収録行と export 分割による不在を区別する。単一の比較結果だけで旧全量照合完了としない。

## 実 bucket / IAM / retention の確認

IaC は [新規独立state](../infra/terraform/audit-archive/README.md) に用意する。既存 backup state を移動・変更しない。writer/verifier/control の別SA、prefix条件付き create/get、監査専用bucketのlistを定義し、WIF bindingは明示設定まで空にする。適用は別途承認する。

変更前に operator が環境名、GCP Project、bucket 名、照合時刻を記録する。以下は読取確認。出力は非公開の運用証跡へ置く。

```sh
gcloud storage buckets describe gs://BUCKET --format=json
gcloud storage buckets get-iam-policy gs://BUCKET --format=json
gcloud storage ls --all-versions --long gs://LEGACY_BUCKET/audit/
```

実10年 retention（最低3653日）、retention lock 状態、public access prevention、uniform access、lifecycle が10年未満で消去しないこと、既存7年 bucket の設定不変を確認する。Terraform 定義の存在だけで実 bucket の一致を保証しない。Lock が未設定なら管理者による変更不能と主張しない。不可逆な Bucket Lock は saved plan と影響を提示し別途承認する。

| 主体 | 許可する操作 | 禁止する操作 |
| --- | --- | --- |
| archive writer | 自環境 archive prefix に create/get、再送/欠番確認に必要な list、control prefix の get | archive 上書き/delete、verification/control 作成、bucket設定変更 |
| verifier | archive/control の get/list、verification prefix の create/get | archive/control 作成、上書き/delete |
| control operator | 承認済み control の create/get/list | writer/verifier と資格情報を共有しない |

`storage.objects.list` は prefix IAM condition だけで object 単位へ絞れない場合があるため、監査専用bucket内の list を個別に承認し、get/create は prefix に制限する。`objectCreator` だけでは再送照合できない。`objectViewer` の bucket 全体付与を安易に writer/verifier の相互読み書き権限へ拡大しない。GitHubからの操作は既存と同じ環境別 WIF/OIDC を使う。

Staging 専用合成 object で、同名 create 2回（2回目412）、異なる内容の再送拒否、応答喪失の再照合、正確なgeneration指定get、writerのcontrol/verificationへの作成拒否、verifierのarchive作成拒否、双方のdelete/overwrite拒否を検証する。試験 object は保持し、自動削除しない。本 PR 内で実 bucket/IAM を変更・検証したとは扱わない。

## 独立監視と秘匿通知

既存日次 Cron とは独立した毎時の監視から `scripts/audit/monitor.mjs` を起動する。接続は G の baseline 確定・環境承認後。既存 DB backup の閾値や schedule は変更しない。

- `APP_ENV`、`AUDIT_MONITOR_ORIGIN`（固定 HTTPS origin）、`CRON_SECRET`、`DISCORD_ALERT_WEBHOOK_URL`、`EVIDENCE_URL`（GitHub Actions run URL）を環境別に設定する。secretを query に含めず redirect を拒否する。
- health は外部系列を読み、最後の完全 receipt から26時間超を `archive_stale` とする。成功履歴なしは control の `monitoringStartedAt` から計時する。未完了/最新chunkのみ/まだinventoryの系列は `archive_incomplete`、読取不能は unavailable。いずれも非成功。
- 独立監視が正常とみなすのは HTTP 200、`ok: true`、`critical: false`、`archive_current` がすべて一致した場合のみ。古い・未完了の判定も HTTP 503、`ok: false`、`critical: true` と固定分類が一致する場合に限り、それ以外は `archive_unavailable` として扱う。
- 正常を観測した実行は標準出力に `archive_current` だけを記録し、終了コード 0 を返す。これは監視時点のアーカイブ状態であり、週次検証の合格や未記録の実行の成功を示さない。
- 通知は Critical、環境、固定分類、run URL だけ。応答本文・例外・識別子は出さず、通知失敗でも非0終了とする。監視自体の予定未実行も既存の外形監視側で確認する。監視 workflow の実接続と未実行通知の証跡は配備時に必要。

## #150 運用証跡の不足点を確認する（オフライン）

`node scripts/audit/archive-evidence.mjs staging preparation private-proof.json` で、対象環境別の証跡への参照が揃ったかを確認できる。切替・新アーカイブ稼働後は `production operation` または `staging operation` を指定する。スクリプトは **ネットワーク、環境変数、DB、GCS、Discordにアクセスせず**、指定JSONを1つ読み取るだけ。この結果は実設定の一致・証跡の真正性・承認・準拠を証明しない。

入力（以下は未記入の例。確認済みにするには担当者が非公開証跡の実物を照合する）:

```json
{
  "schema": "audit-archive-evidence:1",
  "environment": "staging",
  "checks": {
    "foundation_deployment": { "environment": "staging", "status": "pending" }
  }
}
```

| 段階 | 証跡キー | 非公開証跡で確認する対象 |
| --- | --- | --- |
| preparation | `foundation_deployment` | A の実配備、migration履歴、旧アプリ互換 |
| preparation | `archive_deployment` | B の実配備、dual読出し、旧経路との分離 |
| preparation | `retention_settings` | 新bucketの保持・lock・公開防止、lifecycle の実設定 |
| preparation | `legacy_preservation` | 既存7年object・全generationと現在の保持設定を維持 |
| preparation | `identity_separation` | 実IAM/WIF、writer/verifier/controlの分離、非本番での許可・拒否確認 |
| operation | `cutover_and_control_pins` | #151の承認済み切替、全量保全・外部baseline/control固定 |
| operation | `complete_archive_readback` | v2新系列の完全receipt・ordinal/head、generation指定の読戻し、未保全範囲の有無 |
| operation | `monitor_and_delivery` | 独立監視、予定未実行検知、合意済みの通知経路 |

各項目は `environment` と `status` を持つ。 `confirmed` のときだけ、証跡ファイルのSHA-256（小文字16進64桁）を `evidenceSha256` に、確認UTC時刻（ISO 8601・ミリ秒つき）を `reviewedAt` に入れる。未確認・失敗はそれぞれ `pending`・`failed`。`operation` では独立読戻しで確認した最後の完全receiptのUTC時刻を最上位の `latestCompleteReceiptAt` に入れる。確認時点で26時間を超えたreceipt、別環境、未来時刻は完了根拠にできない。既存inventoryや開始時刻を転記しない。

出力は固定の状態と不足・失敗のキーだけ。入力内容やファイル名は表示しない。不完全・不正入力は終了コード1。出力が `evidence_references_complete` でもリポジトリ外の実物をレビューし、承認は既存の手順で別に記録する。JSON・証跡本体・実識別子・秘密値をGitへ入れない。

## Staging 準備 control のオフライン計画

```sh
node --import tsx scripts/audit/staging-preparation-plan.mts < private-preparation-plan.json
node --import tsx --test scripts/audit/staging-preparation-plan.test.mts
```

このツールはネットワーク・DB・GCS・ワークフローに接続せず、ファイルも出力しない。
入力は `audit-staging-preparation-plan:1` 形式。`reviewed.workflow` と
`supplied.workflow` に承認済みのref・commit・workflow SHA・run番号を明示し、
`reviewed.destination` と `supplied.destination` は同じ専用GCPプロジェクト・監査bucket・
Supabase RESTホストに固定する。通常のmain・PR・scheduleや二度目のattempt、`v2`、
長期鍵、writer/controlの同一アカウントは受理しない。対象のSHAは候補の業務コードと
ワークフロー定義で一致させる。パケットに秘密値や監査行を含めない。
`evidence` には上記の既存 `audit-archive-evidence:1` の preparation 証跡参照を用いる。

参照が揃っても結果は `staging_preparation_draft_only`。実装と同じスキーマで
`control/staging/preparation.json` の草案を組み立てるだけで、generation・pin・完了
receiptは発行しない。ファイル中の申告を比較する処理であり、実際の実行元・承認・
権限・証跡本体・一回限りの実行を保証しない。予定ワークフローそのものもまだ追加しない。

後続には、対象実機・権限・固有の実行窓を固定した別承認が必要。A/Bの適用履歴・旧起動
経路・backupを別に確認して専用control operatorが初期controlをcreate-onlyで発行し、
別の読み手がgenerationを固定して読戻しを確認する。B writerのDB接続は専用Stagingの
REST URLとservice-role契約を確認し、バックアップ用DSNや別環境の資格を流用しない。
最初のinventoryを完全アーカイブと数えない。Gの適用・固定v1全量照合・外部baselineと
最終controlの承認までは `v2` を有効にせず、旧Cron・週次も変更しない。

## 確認記録

2026-10-24〜25、Context7: Google Cloud Storage Node SDK7系の create-only precondition と generation 読出し、PostgreSQL17の同一statement snapshot/SECURITY DEFINER、Terraform Google provider7.46.1のprefix IAM条件・custom role・不可逆なretention lockを確認。インストール済み Next.js16.4.3 の Route Handlers guide も確認。SDK7.21系は generation string を Number に変換するため、読出しは SDK の認証を使用した JSON API へ decimal string を直接渡す。

検証コマンド（A/B を空DBへ適用した、専用の使い捨てローカルstackのみ）:

```sh
psql "$LOCAL_DB_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/audit_archive.test.sql
psql "$LOCAL_DB_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/security_hardening.test.sql
node scripts/db/test-audit-archive-concurrency.mjs supabase_db_care-record-audit-150-test
```

並行試験は専用名を強制し、合成データを commit する。最後に実行してそのstackを破棄する。Gの切替fixtureはこの試験DB内だけで有効化する。E2Eは別途ユーザー確認が必要。

合成10万件の v1 初回 snapshot は約1.42秒、snapshot relation は約92MB（既存試験の割当を含む）。この測定を受け、確定後の日次runは未保存v2だけを複製する。準備段階の全量v1 snapshotは長期間放置せず、Gへの切替計画と容量安全弁で管理する。外部系列の再生は全manifest/chunkを検算するため、履歴量とGCS latencyで40秒（health20秒）の予算を超えた場合は非成功となる。運用想定の系列長で測定し、予算に収まらない環境では配備前に実行基盤を拡張する。未測定の長期運用可能性を保証しない。

ローカル試験・非本番接続・本番配備の結果はPRへ区別して記録する。未merge依存を試験DBにだけ追加した検証は、main単独での再構築成功とは記載しない。

### 手動 control・writer の合成実行入口

`scripts/audit/staging-manual-writer.mts` の `publishStagingPreparationControl` と
`runStagingWriterOnce` を合成 Store / Source から実行できる。承認設定側から別途固定した
project、bucket、REST ホスト、ref・commit・workflow SHA・run 番号、保全の証跡 SHA・v1
件数・累積 digest を渡す。対象 workflow や入力パケットだけを固定値の根拠にしない。
control は専用主体で create-only、別主体で current generation と bytes を照合してから pin
する。writer は固定 control を独立に読戻し、ランダム nonce を含む固定 claim を create-only
で獲得した 1 呼出しだけがアーカイブ処理に進む。失敗や応答不明で claim が残った場合は
保全して照合する。削除・上書きや再 dispatch による再開は行わない。

独立した読み手が manifest 系列・chunk・最終 receipt を再生し、今回の DB run、保全側の
件数・digest と照合した場合にだけ `staging_inventory_read_back` を返す。これは切替前の
inventory の結果。v2 検証の成功 receipt、切替・週次の有効化には使わない。

実環境に接続するには次の最小構成が必要。

- 保護された Staging の手動 workflow とレビュー済み ref/SHA。provider 側で repository /
  owner ID、固定 workflow、ref/環境、初回の手動実行を検証し、writer・control・verifier の
  別 WIF subject にそれぞれ `roles/iam.workloadIdentityUser` を限定する。非保護 Preview、
  長期鍵、共通引受主体には権限を付けない。
- 実行基盤に `VerifiedRuntime` を配線する。認証済み実行主体と有効期限、固定した実行 claims、
  承認済み保全証跡の実物を照合する。writer に control や verifier の資格を置かず、独立した
  実行主体の読戻し結果を認証された経路で受け取る。
- `createArchiveStore` を専用 bucket に接続する。writer は archive prefix の create/get と
  bucket list、control は固定 control の create、verifier は control/archive の get と bucket
  list。既存 Terraform は control prefix 単位の create であるため、手動 control 専用の付与は
  固定 object 条件に狭める。更新・削除・保持緩和権限を付けない。
- 手動の `createStagingArchiveSource` は監査用 SDK 実装を再利用し、固定 Staging REST
  ホストの B RPC（begin/read/cache）だけに通信する。専用の保護 runner の実行プロセスに
  既存 Staging サーバー資格を限定し、通常の GitHub Secrets、共有 runner、Preview、
  backup 用 DSN に載せない。独立読戻し前の従来の成功監査イベントは発行しない。

配備・IAM 変更は含まれない。テストは次の入口で、
plan の CLI に加え、control 発行、1 回の writer、並行呼出し、独立読戻し失敗を検証する。

```sh
node --import tsx --test scripts/audit/staging-preparation-plan.test.mts scripts/audit/archive-evidence.test.mjs
```

### 保護された Staging の手動実行アダプタ

`node --conditions=react-server --import tsx scripts/audit/staging-archive.mts <command> <policy> <request> <output>`
が実環境配線用の入口。policy と request は非公開の通常ファイルで渡す。承認者が runtime
側に配置する policy で `projectId`、`bucket`、`databaseHost`、`providers`（writer /
control / verifier を別々に固定）、`ref`、`commit`、`runNumber`、`runId`、`oidcOrigin`、`release` を固定する。
GitHub 入力や writer の申告を policy に転記しない。

| 順序 | コマンドと固定する入力 | 読戻し条件 |
| --- | --- | --- |
| 準備 control | `issue-control`。preparation release の `control:null` と承認済み v1 保全の evidence/count/digest。request は準備 plan | 別主体が候補の現行 generation・bytes を確認し、承認者が次の policy に pin |
| 準備アーカイブ | `publish`。preparation release に上記 pin。request は同じ準備 plan | writer の output は submission。verifier の別実行 `read-back` に submission の固定 ref と policy の `expectedWriterRunId` を渡し、全 chunk と v1 保全差分を照合 |
| 手動切替 | #151 の承認・固定入力・バックアップ／監査例外・drain・ロック内照合の運用手順 | 切替後の固定 v1 全量と旧 export を照合し、専用 control operator が baseline/final control を発行。独立読戻しした pin を別承認者が固定 |
| 切替後アーカイブ | `publish`。post_cutover release の `cutoverId`、最終 `control`、`approval` に固定。request は `cutoverApproval` | verifier の別実行 `read-back` が今回の DB archive run を、現行 complete manifest と全 chunk の再生結果に結び付ける |

`AUDIT_STAGING_MANUAL_ENABLED=true` が無ければ、ファイルを開く前に停止する。必要な
runtime 設定は `APP_ENV=staging`、`GCP_PROJECT_ID`、`EXPECTED_GCP_PROJECT_ID`、
`GCS_AUDIT_BUCKET`、既存 bucket がある場合は `GCS_AUDIT_LEGACY_BUCKET`、
`AUDIT_ARCHIVE_MODE=inventory|v2`、`AUDIT_CONTROL_OBJECT`、`AUDIT_CONTROL_GENERATION`、
`AUDIT_CONTROL_SHA256`、`AUDIT_CONTROL_SIZE`。writer だけに
`AUDIT_STAGING_PROTECTED_WRITER=true`、完全一致する `NEXT_PUBLIC_SUPABASE_URL`、
既存のサーバー用 `SUPABASE_SERVICE_ROLE_KEY` を付与する。専用保護 runtime 自体が未整備なら
外部実行を止める。通常の開発/PR/Preview、共有 runner、バックアップ DSN に代替しない。

GitHub OIDC はランナーが発行した token URL と bearer を使う。送信先は policy の
`oidcOrigin` に固定した `run-actions-<番号>-azure-<リージョン>.actions.githubusercontent.com`
の HTTPS origin と、`/<番号>//idtoken/<UUID>/<UUID>?api-version=2.0` の原文が一致する場合だけ。
別ホストへの転送、リダイレクト、追加 query、広い suffix allowlist は使わない。
GitHub の公開仕様はランナーが URL を供給すると定めており、URL の形式は固定仕様として
公開されていない。この経路で観測済みの形式を合成で再現し、実ランナーの形式は別途確認する。
Actions toolkit は既存の固定依存に含まれないため追加せず、同一 JWT の claims 照合から
STS・impersonation まで、固定送信先・10秒制限・自動再試行なしの API 呼出しにする。
provider の許容 audience は
`https://iam.googleapis.com/<固定 provider>`、issuer は
`https://token.actions.githubusercontent.com`。repository / owner / actor ID、固定
`workflow_ref` ・ `workflow_sha`、ref、commit、self-hosted の手動起動初回試行、固定 run、主体別の
保護環境 `staging-audit-writer` / `staging-audit-control` / `staging-audit-verifier` を
照合する。GCP provider の attribute condition と IAM でも同じ境界を設定し、各 provider の
principal が対応する SA だけを引き受けられることを適用前に確認する。STS がその JWT を
受理し、固定 SA の impersonation が成功して初めて Store を生成する。STS/impersonation の
成否が不明ならその実行を停止し、自動で再要求しない。

固定 claim 作成の応答が不明・出力保存に失敗した場合は、DB を再起動せず、別主体で既存
claim / submission / manifest を照合する。期限切れ、読戻しなし、権限不足、同一 phase の
再実行は成功にしない。認証失効とローカル60秒の早い方を各 Store 操作に適用し、
DB RPC はさらに1回10秒で打ち切る。DB の送信前に origin・RPC・有効時間を再確認する。
すでに送った DB/GCS リクエストを取り消せたとは扱わず、不明応答を再送せず別主体で照合する。
writer の証跡は固定 claim・submission。verifier の読戻し結果を区別して保存する。
従来の Production publisher の成功監査イベントは従来の入口で発行する。

#### 手動 workflow の運用前確認

`.github/workflows/audit-archive-staging-once.yml` は明示 dispatch 専用。リポジトリ変数
`AUDIT_STAGING_MANUAL_WORKFLOW_ENABLED=true`、`AUDIT_STAGING_MANUAL_REF`、
`AUDIT_STAGING_MANUAL_SHA` を固定し、役割別環境で `AUDIT_STAGING_ROLE_ENABLED=true`
を承認するまで OFF。GitHub のデフォルトブランチに workflow を反映する作業も別途必要。

- 3つの runner group `care-record-audit-staging-{control,writer,verifier}` を、当該 workflow
  と承認済み ref に限定する。保護環境 `staging-audit-{control,writer,verifier}` の required
  reviewers と branch 制限を設定し、通常の公開 PR ジョブ、他リポジトリ、共有 runner
  から group・承認資料・資格情報を使えない設定を独立確認する。制限を強制できない
  GitHub 設定では enable しない。
- GitHub と GCP の発行条件で repository / owner / actor ID、role 固有の environment と
  subject、ref、workflow、issuer、audience、self-hosted を照合する。保護 runner は Linux、
  Node 24 と検証済みの npm キャッシュを用意し、承認者が run ID ごとに
  `/run/care-record/audit-staging/<runId>/policy.json` と `request.json` を mode 0600 で
  保護配置する。結果は同ディレクトリの `result.json` のみ。workflow はアップロードしない。
- runner 割当、保護環境、WIF provider/subject binding、実 IAM、実 token URL と REST 接続の
  互換性は未確認。writer の DB 接続資格はこの workflow の変数・入力で付与しない。
  既存の cron や Production へ接続するトリガーは設けない。
