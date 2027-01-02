# デプロイ運用手順書

この文書はアプリケーションのリリース運用に関する正本です。個人で保守する場合の手順を示します。末尾に記載した外部サービスの設定には、未適用または未確認の項目があります。この文書を、リリースや運用切替が完了した証拠として扱わないでください。

## 目標とする構成

- CodexのIssue自動実装は `codex/issue-<番号>-<説明>`、手動機能開発は `feature/<説明>`、Issueを伴わない保守は目的が分かる `docs/*`、`chore/*` などを使います。原則1 Issue = 1 branch = 1 PRとし、作業開始時点の最新 `origin/main` を基点にします。作業中のbranch/worktreeを無断で再利用せず、マージ後の不要branchは参照確認と必要な承認を経て削除します。詳細は[AGENTS.md](../AGENTS.md)。常設の `staging` ブランチは任意ですが、配備参照を確認できるまで削除しません。
- 既存のVercelプロジェクト `care-record`（Production）と `care-record-staging`（Preview）を維持します。目標は、`care-record` では `main` からProductionへ配備し、`care-record-staging` では必要な統合候補のcommitだけを明示的にPreviewへ配備する構成です。
- StagingとProductionのSupabaseプロジェクトを分けます。ローカルE2Eで確認できないホスト済みAuth、Storage、外部連携の確認にはStagingプロジェクトを使い、合成データまたは匿名化データを使用します。
- 本番は既存のVercel Git連携（mainのみ）を維持します。通常の開発pushはGitHub CIだけで検証し、ホスト済み検証に必要な統合候補だけStaging Previewへ明示配備します。新しい配備workflow・token・有料プランは追加しません。
- `full-backup.yml` と `backup-freshness.yml` は、バックアップと鮮度確認の別々の運用として維持します。`/api/health` のエンドポイントと通知経路が正常になった後も、外形監視を1系統維持します。バックアップとhealth確認は互いの代わりにはなりません。

### ビルド枠を節約する運用（2027-01-02改訂）

- `vercel.json` の `git.deploymentEnabled` は `{"**": false, "main": true}` を正本にします。Vercelのminimatchで全branchを非配備にし、完全一致のmainだけを許可します。複数規則に一致すると一つでもtrueなら配備されます。旧来の個別branch除外451件を置き換え、今後はbranch名を追記しません。
- subagentは個別worktreeで並列開発し、対象テストをローカルで実施。互換性のある変更を統合候補にまとめ、GitHub CIの必要な検証は従来通り通します。失敗を修正してpushするたびにVercel Previewを作らないでください。
- CI合格後、実際のホストやOAuth等の検証が必要な場合だけ `care-record-staging` のDeployments → Create Deploymentから合格済みのcommit SHAを指定し、**Preview**対象・Staging専用環境であることを確認して明示配備します。通常の開発や資料更新だけなら不要です。自動配備用の例外branchは作成しません。
- `care-record` のmain配備と既存の環境分離・Cron・秘密情報・復旧方法は維持します。main統合前にCI、必要なStaging検証、DB変更の有無と安全な適用順を確認します。既存のmain自動配備を無条件のリリース承認とみなさず、DB/本番操作の承認範囲を維持してください。
- VercelのIgnored Build Stepでキャンセルされた配備も上限に数えられるため、これだけに依存しません。上限に達した場合は新規配備・再試行を止め、CI/ローカル開発を進め、回復後に必要な候補を一度だけ配備します。別アカウント・追加課金・上限回避は行いません。
- [Vercel Git設定](https://vercel.com/docs/project-configuration/git-configuration) / [ビルド管理](https://vercel.com/docs/builds/managing-builds) / [配備方法](https://vercel.com/docs/deployments)。この改訂のrepoテストは実配備成功を意味しません。自動抑止の外部実測と明示Previewは、次の必要な操作の機会に検証します。

## 初回設定と切替

1. GitHubで `main` のrulesetまたはbranch protectionを設定し、[testing.md](testing.md)に記載した固定名のCI判定を必須にします。単独の保守担当者は自己レビューとチェック成功後にマージできる設定とし、通常変更に2人目の人間によるレビューを必須にしません。
2. Vercelの設定を読み戻して確認します。`care-record` のProduction Branchは `main` とし、Previewフィルターではfeatureブランチを除外します。このPreviewスキップフィルターは2026-09-23に適用し、読み戻して確認済みです。`care-record-staging` はPreview専用フィルターを維持し、CI合格済みcommitを明示指定したPreviewが作られることを確認します。Deployment Protectionと、PreviewがProductionの秘密情報やデータへアクセスできないことも確認します。
3. [.env.example](../.env.example)を変数名の参照先として、各Vercelプロジェクトの適切な環境スコープにアプリ変数を設定します。Supabaseの参照先と鍵は環境ごとに分けます。サーバー専用値に `NEXT_PUBLIC_` から始まる名前を使わないでください。[`care-record` の環境変数設定](https://vercel.com/shougayaki-1s-projects/care-record/settings/environment-variables)で、`SUPABASE_SERVICE_ROLE_KEY` を**Productionのみ**に設定してください。値はSupabase Dashboardの**本番プロジェクト**の Settings → API Keys で確認し、既存の本番Supabase URLと同じプロジェクトの鍵を使います。ヘルスエンドポイントがこの変数を必要とします。値はVercelの安全な入力欄で設定し、ログ、PR、文書、チャットへ表示・転記しないでください。確認時は変数名と環境スコープだけを読み戻します。変更は既存の配備には反映されず、次のProduction配備から有効になります。
4. バックアップと外形監視のworkflowでは、既存のGitHub Environmentを再利用します。workflowは小文字の `staging` と `production` を指定しますが、確認済みアカウントには `Production` という既存Environmentがあります。workflowの参照先がこの既存Environmentであることを確認してください。大文字・小文字だけが異なるEnvironmentを追加作成しないでください。

   [GitHubリポジトリのEnvironments設定](https://github.com/shougayaki-1/care-record/settings/environments)から既存の `Production` Environmentを開き、**Environment secrets → Add secret** で `DISCORD_ALERT_WEBHOOK_URL` を設定してください。workflowがこのEnvironmentを使うことを確認したうえで、値をGitHubの安全なsecret入力欄に登録します。値をログ、PR、文書、チャットへ表示・転記しないでください。読み戻す場合はsecretの登録有無とEnvironment名だけを確認し、secret値は表示しません。

   対応するEnvironmentに次のSecretsを設定します。

   - `BACKUP_DATABASE_URL`（Supavisor session pooler）
   - `DISCORD_ALERT_WEBHOOK_URL`
   - `VERCEL_AUTOMATION_BYPASS_SECRET`（Deployment Protectionがヘルス確認を妨げる場合のみ）

   次のEnvironment variablesを設定します。

   - `GCP_WORKLOAD_IDENTITY_PROVIDER`
   - `GCP_BACKUP_SERVICE_ACCOUNT`
   - `GCS_BACKUP_BUCKET` と `GCS_REPLICA_BUCKET`
   - `BACKUP_CONFIG_VERSION` と `BACKUP_KEY_ID`
   - 外形監視workflow用の `HEALTHCHECK_URL`

   各jobでの使用箇所は3つのworkflowファイルで確認します。クラウドE2E用のEnvironmentやE2E Supabase secretsは作成しないでください。E2EはローカルSupabaseを使います。

   `external-health.yml` は通常、5分ごとに実行されます。Environment secretを登録しただけでは通知の到達を確認したことになりません。安全な方法で通知を実際に発生させ、GitHub Actionsの実行結果とDiscordへの到達を確認してください。通常の成功実行だけでは失敗通知の経路を確認できません。通知が届かなければ原因を調べ、通知経路を確認できるまで切替を完了扱いにしないでください。secret値は実行ログや証跡に含めません。
5. バックアップmoduleのWorkload Identity Federationにある `github_refs` は完全なrefで設定します。現在のTerraform検証は、branchまたはtagの完全なrefを受け入れ、wildcard patternは受け入れません。定期・手動のバックアップworkflowは `main` から実行されるため、両環境のidentityで `refs/heads/main` を許可できます。GitHub Environmentの選択でStagingとProductionを分け、Productionは `main` に限定します。
6. 現在のバックアップ・復元の証跡を確認します。バックアップ方式が変わった場合、または証跡の更新時期に達した場合は[backup-restore-bcp.md](compliance/backup-restore-bcp.md)に従って復元リハーサルを繰り返します。鮮度アラートの経路を確認し、運用切替の完了を宣言する前に外形監視と通知を直します。完全データベースバックアップと鮮度監視を維持してください。旧 `keep_alive.yml` はリポジトリから削除済みであり、health monitorではありません。

この切替では、`DISCORD_ALERT_WEBHOOK_URL` の設定後に通知経路を確認し、サービスオーナーの明示承認を得てからPR #17をマージしてProductionへ配備します。通知テストと今回のリリースに対する承認は2026-09-24に得ました。`main` のbranch protectionにおける必須承認数0という設定は変更しません。

## 通常のアプリケーションリリース

1. 作業開始時点の最新 `origin/main` から、上記の用途別命名に従うbranchと専用worktreeを作り、変更を加えてPRを作成します。
2. 差分全体を自己レビューし、GitHub CIの結論を確認します。ホスト済みAuthや外部連携の確認が必要な場合のみ、上記手順で合格済みcommitのStaging Previewを明示配備し、Preview URLを記録します。
3. データベース変更がなければ、チェック成功後にPRをマージします。Vercel Git連携により、結果の `main` commitがProductionへ配備されます。今回の切替に関するPR #17とProduction配備は、上記の個別承認を得てから進めます。
4. `/api/health` を確認し、サインインして最小限のテスト記録を1件保存します。候補SHA、CI結果、配備URL、スモークチェック結果をPRに記録します。
5. リリースに失敗した場合は、以下のアプリケーション切り戻し手順を使い、対象となった配備と結果を記録します。

通常リリースでは、新たな復元訓練、法務レビュー、初回提供向けの全証跡確認は必要ありません。初回のサービス提供、重要なシステム変更、および定期実施の時期に行います。

## データベースのリリース

各migrationは、明示したSupabaseプロジェクトに対して手動で適用します。適用ごとに候補SHA、migrationファイル、対象プロジェクトを確認してください。以下のSupabase CLIバージョンはCIで固定しているバージョンと一致します。

[DBリリース証跡テンプレート](templates/db-migration-release-evidence.md)を候補ごとにコピーして使います。空DBと既存DBアップグレードのCI、StagingとProductionそれぞれの履歴・dry-run、実適用と適用後の履歴を別々に記録します。CI成功やdry-run成功を、共有DBに適用済みの証拠として扱いません。候補SHAや対象migrationが変わった場合は、以前の照合を新候補に流用しません。環境の実内容を確認する操作と実適用は、それぞれ承認された範囲だけ行います。

**歴史的な環境別差分がある場合は、履歴の取得後すぐに[事前照合](#承認済みの歴史差分の事前照合)で分類し、通常のdry-runより前に未知・不一致を止めます。** 既知差分を判断できても実適用の承認とはなりません。

1. 新しいmigrationファイルを追加します。共有データベースに適用済みのmigrationを編集または削除しないでください。現在のアプリと候補アプリの両方で動作する追加的な変更を優先します。
2. 上記の用途別命名に従う作業branchから開始します。CLIをStagingプロジェクトに接続し、migration履歴を確認します。次のコマンドを実行する前に、Supabase Dashboardで `$STAGING_PROJECT_REF` がStagingプロジェクトのrefと一致することを確認します。

   ```sh
   npx --yes supabase@2.108.0 link --project-ref "$STAGING_PROJECT_REF"
   npx --yes supabase@2.108.0 migration list --linked
   npx --yes supabase@2.108.0 db push --linked --dry-run
   ```

   接続先のmigration履歴と適用待ちmigrationをPRと照合します。dry-runの結果がレビュー済みmigration一式と一致した場合に限り、Stagingへ適用します。

   ```sh
   npx --yes supabase@2.108.0 db push --linked
   ```

3. migrationがホスト済みAuth、Storage、外部連携を変更する場合は、Stagingを使うPreviewで確認します。結果をPRに記録します。
4. Productionに適用する前に、Supabase Dashboardで `$PRODUCTION_PROJECT_REF` がProductionプロジェクトのrefと一致することを確認します。直近の完全バックアップ成功と鮮度チェック合格を確認してから、Productionへ接続して状態を調べます。

   ```sh
   npx --yes supabase@2.108.0 link --project-ref "$PRODUCTION_PROJECT_REF"
   npx --yes supabase@2.108.0 migration list --linked
   npx --yes supabase@2.108.0 db push --linked --dry-run
   ```

   対象プロジェクト、履歴、dry-runがレビュー済みmigration一式と一致する場合に限り適用します。

   ```sh
   npx --yes supabase@2.108.0 db push --linked
   ```

   PRには公開可能な候補SHA、CIリンク、環境区分、確認・適用の有無と判定だけを記録します。実project ref、環境別の履歴とdry-runの証跡、非公開migrationの情報、バックアップ詳細はアクセス制限のある運用記録に分けます。未確認の項目や意図と異なる値があれば作業を中止します。
5. Productionのschemaが稼働中のアプリと互換であることを確認してからPRをマージします。Vercelはその後、`main` から新しいアプリを配備します。Productionへの変更を行う場合は、本件の個別承認を得てから進めます。
6. 古いcolumn、constraint、functionは、配備済みのすべてのアプリコードが使わなくなった後、別リリースで削除します。

Production DBの変更が稼働中アプリと安全に共存できない場合は作業を止め、expand、migrate、switch、contractの各段階に分けてリリースします。適用済みmigrationファイルを書き換えて取り消そうとしないでください。

### 承認済みの歴史差分の事前照合

[#321](https://github.com/shougayaki-1/care-record/issues/321) の既存手順を維持し、[#823](https://github.com/shougayaki-1/care-record/issues/823) で既知の履歴と未知の不一致を早期に区別する。過去の個別承認済みのProduction限定変更2件は、以前の正規リリース（#708）のアクセス制限付き運用記録とcanonical原本を用いて、対象環境・承認・元版・元ファイル・文ごとのfingerprintを確認する。実番号・名称・原本・内部識別子・限定保管先はGit/公開PRに記載しない。

1. リリース担当は制限付き運用記録の既知歴史台帳を取得する。登録・更新には過去の承認、対象環境、適用後確認、canonical原本の一致を一度レビューし、台帳のSHA256を別の承認記録に固定する。台帳の紛失・取得不能・根拠不明を空の台帳に置き換えない。歴史差分がないと確認した環境は、明示した空台帳を使う。
2. 対象候補・環境・プロジェクトを確認した既存の許可済み読み取り手順から、最新のmigration履歴、特に歴史差分の名称及び保存された文の順序付きfingerprintを取得する。対象候補・取得時刻・環境識別を同じ記録に固定し、実値や文は制限付き保管する。通常の履歴照合だけで文fingerprintが取得できない場合は確認不足として停止する（秘密の取得・DB接続の追加承認を省略しない）。
3. 下記validatorの `history` で**通常候補の現物ファイル**・既知台帳・canonical原本・現在履歴を照合する。既知の歴史差分は該当環境で既適用と分類し、前回と同等の承認済み歴史overlay手順が必要な場合のみ、その原本の完全一致を保った別の準備ディレクトリを用いる。既知版の再実行・履歴修復や共有DBの順序条件を無効化しない。
4. 正規のdry-runを実施し、その同一準備ディレクトリと結果・履歴を `full` で照合する。予定はレビュー済みの新規通常migrationのみ、同順序でなければ停止する。対象、候補、履歴、準備ファイルが変われば必要な読み取りをやり直す。validatorは接続も適用も行わない。成功は承認、バックアップ鮮度、互換性、適用直前/直後確認、空DB・旧基準アップグレードCIの代替ではない。実際のDBを必要としないリリースでは接続しない。

validatorはNode標準機能だけで実行できる。合成試験は `npm run test:ci-scope` が収集する。実際の入力ファイル/台帳/保管先・コマンドの生出力をPR/CIに置かない。

```sh
# 変数は、許可された制限付き運用記録の読取位置を指す。例示の値を環境へ登録しない。
node scripts/ci/check-migration-release-history.mjs history "$REVIEW_JSON" "$OBSERVED_JSON" "$APPROVED_REGISTRY_JSON" "$APPROVED_REGISTRY_SHA256" "$CANONICAL_DIR" "$CLEAN_MIGRATIONS_DIR"
# 同一対象・候補の実際のdry-runを得た後、実際に使用した準備directoryを照合:
node scripts/ci/check-migration-release-history.mjs full "$REVIEW_JSON" "$OBSERVED_JSON" "$APPROVED_REGISTRY_JSON" "$APPROVED_REGISTRY_SHA256" "$CANONICAL_DIR" "$DRY_RUN_MIGRATIONS_DIR"
```

**既存captureの取り込み（推奨）**：既存の制限付きrelease manifest／履歴列とdry-run予定名を格納するJSON／名称・件数metadata／文positionとSHA256の収集結果を直接読み込み、上記の正規化JSONを別々に手書きしない。既存収集処理が、ファイル参照とSHA256、同じ候補・対象・観測時刻のcontextを持つ制限付きcapture descriptorを生成する。新規の認証・DB接続処理はvalidatorに設けない。review済みmanifestの `pending` は承認された新規予定、観測receiptの `pending` は現時点のdry-run予定（別の根拠）。観測用ファイルの生CLIログを渡さない。

```sh
node scripts/ci/check-migration-release-history.mjs capture history "$CAPTURE_DESCRIPTOR" "$APPROVED_REGISTRY_SHA256"
node scripts/ci/check-migration-release-history.mjs capture full "$CAPTURE_DESCRIPTOR" "$APPROVED_REGISTRY_SHA256"
```

既存のcapture手順がdescriptorを出していない場合も、毎回手書きでJSONを作る必要はない。既存の候補/環境確認と、レビュー済み・取得済みの各証跡のファイル参照・取得時刻・digestをシェル変数から**一つのコマンド**で直接消費できる。`history` はdry-run時刻値を使わない。履歴や各行を再転記しない。descriptor対応・direct対応は同じ検証器であり、どちらか一方だけを使用する。

```sh
node scripts/ci/check-migration-release-history.mjs direct "$PHASE" \
  "$ENVIRONMENT" "$CANDIDATE_SHA" "$VERIFIED_TARGET_SHA256" \
  "$REVIEWED_AT_UTC" "$HISTORY_READ_AT_UTC" "$DRY_RUN_AT_UTC" \
  "$REVIEWED_MANIFEST" "$REVIEWED_MANIFEST_SHA256" \
  "$CAPTURED_HISTORY_AND_PLAN" "$CAPTURED_HISTORY_AND_PLAN_SHA256" \
  "$CAPTURED_METADATA" "$CAPTURED_METADATA_SHA256" \
  "$CAPTURED_STATEMENT_HASHES" "$CAPTURED_STATEMENT_HASHES_SHA256" \
  "$APPROVED_REGISTRY_JSON" "$APPROVED_REGISTRY_SHA256" "$CANONICAL_DIR" "$CANDIDATE_MIGRATIONS_DIR"
```

capture descriptorの例（すべてプレースホルダー。実体は制限付き保存。`history` には通常候補directory、`full` には実際のdry-run directoryを指定する）：

```json
{
  "context": {
    "environment": "production",
    "candidateSha": "<reviewed head SHA>",
    "targetFingerprint": "<target SHA256>",
    "reviewedAt": "<UTC>", "historyReadAt": "<UTC>", "dryRunAt": "<UTC>"
  },
  "manifest": {"path": "<reviewed migration path/SHA manifest>", "sha256": "<reviewed digest>"},
  "receipt": {"path": "<history table and dry-run filenames JSON>", "sha256": "<captured digest>"},
  "metadata": {"path": "<historical version/name/statement_count JSON>", "sha256": "<captured digest>"},
  "fingerprints": {"path": "<historical version/statement_position/statement_sha256 JSON>", "sha256": "<captured digest>"},
  "registryPath": "<fixed approved restricted registry>",
  "canonicalDir": "<canonical originals>",
  "releaseDir": "<clean candidate or actual dry-run directory>"
}
```

manifest既存形式の `environment`・`sourceHead`（または `head`）・`paths: [{path,sha256}]`・`pending: [filename]`、receiptの `history: [[local_version,remote_version], ...]`（ない側は空文字列）、`pending: [filename]` を使う。歴史metadata/fingerprintはそれぞれ `rows`（版・名称・文数／版・1始まり文位置・文SHA）で、任意の表示順から文位置を復元し欠落・重複を拒否する。歴史差分がない環境では確認済みの空rowsを使う。個別のファイルは必ずdescriptorの記録SHAと一致させ、今回の読み取りがその候補・対象であると既存の運用記録から確認する。取得方法が異なる環境は無理に推測変換しない。台帳作成は正本・適用承認・対象bindingの独立確認を**登録時に一度**行い、以後は同じ版を機械照合する（未登録または現状不一致の場合の判断を省略しない）。

**入力形式（schemaVersion: 1）**：既存のリリース証跡取得・候補manifest生成を再利用するアダプターは、その環境で承認された正規のmetadataから次の形へ自動変換する（担当者が多数の版・SHAを毎回転記しない）。サンプル/合成fixtureには実環境値を用いない。全版・順序・取得完全性を確認してから入力を作る。

| 入力 | 必須フィールド |
| --- | --- |
| review | `schemaVersion`, `environment`（staging/production）, `targetFingerprint`（制限付き記録の同一プロジェクト識別のSHA256）, `candidateSha`（40桁）, `reviewedAt`（UTC）, `migrations`（昇順の `{version,name,fileSha256}` 全件）, `approvedNewVersions`（昇順のレビュー済新規版） |
| observed | 同一 `schemaVersion/environment/targetFingerprint/candidateSha`, `historyReadAt`（UTC）, `history`（昇順の `{version,name?,statementSha256?}` 全件。歴史行ではname及び文fingerprint必須。古い通常行で名称なしはnull）、`full` の場合は `dryRunAt` と `dryRun`（昇順の `{version,name}` 予定全件） |
| trust register | `schemaVersion/environment/targetFingerprint`, `entries`（昇順の `{version,name,fileSha256,statementSha256,approvedAt,approvalEvidence,appliedEvidence}`）。`approvedAt` はUTC、approval/appliedの参照は制限付き。元ファイルは `${version}_${name}.sql`。 |

時刻は末尾が `Z` のUTCで、小数秒は省略または1〜6桁。時系列はマイクロ秒まで比較する。桁数を合わせるために台帳原本や承認記録を書き換えない。

SHA256は原本ファイルの正確なbytesと、正規の履歴に保存されている各文のUTF-8 bytes（配列順・各文を維持。再分割・再整形はしない）を使用する。`history` 検査のdirectoryは通常候補のファイル群のみ、`full` は実際のdry-runに使用した通常候補＋承認済み歴史原本のファイル群。既知台帳のSHA256は観測データと別の承認記録から指定し、同じ入力から都度計算して信用しない。観測時刻の前後関係と候補・環境を検査するが、validator単体では取得元の真正性・読み取り時刻の実在・記録内容の承認や最新性を保証できない。既存の担当確認と適用直前の再照合は維持する。

成功時には `ok`、検査段階、通常適用済・既知歴史・新規予定の件数のみ、失敗時には `ok:false` と固定理由コードのみを出力する。失敗理由の詳細は制限付き記録内で調査する。旧履歴の不一致を通すために台帳を変更したり、適用済みの版を再実行/repairしたりしない。CIで行うのは合成入力のvalidator試験のみであり、本番の許可は得られない。

## アプリケーションの切り戻しとデータベース復旧

アプリケーション配備に問題がある場合は、Vercelで直前の正常なProduction deploymentを開き、Vercelの配備操作を使って切り戻すか、そのdeploymentをpromoteします。その後、health、サインイン、最小限の記録保存を確認します。使用したdeploymentと結果をPRまたはインシデント記録に残します。

アプリケーションの切り戻しではデータベースは元に戻りません。migrationによってデータ損失または互換性のないschemaが発生した場合は、アプリ変更を止め、[backup-restore-bcp.md](compliance/backup-restore-bcp.md)に従ってください。データベースの復元は、対象、バックアップ世代、証跡記録を明示して行う別の復旧作業です。

## バックアップと監視の運用

- `full-backup.yml` はスケジュール実行され、手動実行では `staging` または `production` を指定できます。Production migrationの前に、直近の成功バックアップが承認済みの鮮度期間を超えている場合は手動実行します。
- `backup-freshness.yml` は完全バックアップと複製先の鮮度を1時間ごとに確認します。アプリケーション配備とは独立して通知経路を維持します。
- `external-health.yml` は個人情報を含まない `/api/health` エンドポイントを5分ごとに確認します。GitHub Environmentに `HEALTHCHECK_URL` と `DISCORD_ALERT_WEBHOOK_URL` が必要です。Deployment Protectionが確認を妨げる場合は、workflowがサポートする `VERCEL_AUTOMATION_BYPASS_SECRET` も設定します。workflowが失敗したらエンドポイントと通知経路を調査してください。GitHubの実行がgreenでも、本番機能がすべて正常である証拠にはなりません。
- 初回のサービス提供前と、その後は[backup-restore-bcp.md](compliance/backup-restore-bcp.md)で定めた周期で完全な復元リハーサルを実施します。世代、対象プロジェクト、実測したRPO/RTO、証跡を記録します。
- アプリケーションの日次業務exportは完全な論理データベースバックアップとは別の役割があります。両方を維持します。

## 読み取り専用の状況記録（2026-09-24、PR #17の配備前）

外部設定は2026-09-23と2026-09-24に確認しました。以下は確認したアカウントの状態を示すもので、このbranchからProductionへ配備した証拠ではありません。

- GitHub Actionsは有効です。直近の完全論理バックアップとバックアップ鮮度確認は成功しました。
- 外形監視workflowには過去の失敗履歴があります。run `35788093677` はHTTP 200確認と失敗通知の両方で失敗しましたが、HTTP statusはログに記録されておらず、当時の原因は断定できません。`HEALTHCHECK_URL` は既存の `Production` Environmentで `https://care-record.shoug.org` に設定済みです。2026-09-24には `DISCORD_ALERT_WEBHOOK_URL` の登録をsecret名だけで確認しました。通常の[監視run `35987554237`](https://github.com/shougayaki-1/care-record/actions/runs/35987554237)は成功しました。通知テストの[run `35987690858`](https://github.com/shougayaki-1/care-record/actions/runs/35987690858)では一時的なテスト用URLにより監視本体を意図的に失敗させ、Discord通知ステップは成功しました。監視URLを元に戻し、[run `35987818853`](https://github.com/shougayaki-1/care-record/actions/runs/35987818853)の成功を確認しました。通知ステップの成功はWebhookがリクエストを受理したことを示し、個々の利用者がメッセージを読んだ証拠ではありません。
- PR #17は2026-09-24にApp、空DBとpgTAP、UI、依存監査、secret scan、ローカルSupabase E2E、最終 `CI` checkに合格しました。`care-record-staging` のPreviewはREADYになり、Vercel SSOが必要です。
- `main` のbranch protectionは2026-09-24に設定し、読み戻して確認しました。PRと `CI` checkを必須とし、単独の保守担当者のため必須承認数を0に設定し、adminにも適用します。force pushと削除は禁止しています。
- 旧 `e2e` GitHub Environmentには、クラウドE2E用secretが6件残っています（`E2E_SUPABASE_ANON_KEY`、`E2E_SUPABASE_SERVICE_ROLE_KEY`、`E2E_SUPABASE_URL`、`SUPABASE_ACCESS_TOKEN`、`SUPABASE_DB_PASSWORD`、`SUPABASE_PROJECT_ID`）。置き換え後のCIがPRで成功し、参照するworkflowがないことを確認してから削除してください。Environmentを削除すると保存済みのsecret値も削除されます。置き換え後のCIは成功済みですが、この削除は未承認で、実行していません。
- 2つのVercelプロジェクトが存在します。StagingはPreviewをbuildします。ProductionプロジェクトでPreviewを省略するフィルターは2026-09-23に適用し、読み戻して確認しました。
- Production Vercelの変数一覧には当初 `SUPABASE_SERVICE_ROLE_KEY` がProduction scopeになく、PreviewとDevelopmentのみに存在しました。2026-09-24にProduction scopeへの追加を変数名とscopeだけで確認しました。値は表示・転記していません。設定は次のProduction配備から有効になります。現在配備中のhealth endpointがHTTP 200を返していたことと、過去の監視失敗との因果関係は断定できません。

GitHubの既存 `Production` Environmentに `DISCORD_ALERT_WEBHOOK_URL`、`care-record` VercelプロジェクトのProduction scopeに `SUPABASE_SERVICE_ROLE_KEY` が登録されたことを、値を表示せず確認しました。通知テストとサービスオーナーのリリース承認も完了しています。PR #17のマージ後はProduction配備、health、サインイン、最小限の記録保存を確認し、結果をPRに記録してください。旧 `e2e` Environmentの削除は、6件のsecret値を消すため今回の切替では実施しません。

## 仕様確認に使った資料

このrunbookの今回の更新にあたり、2026-09-24にContext7で最新の資料を確認しました。

- [Vercel Git配備](https://vercel.com/docs/deployments/git): Production Branchの動作と、その他のbranchからのPreview配備。
- [GitHub Environment secrets](https://github.com/github/docs/blob/main/content/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets.md): Environmentを指定したsecret設定方法。
- [GitHub Environmentsの管理](https://github.com/github/docs/blob/main/content/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments.md): workflowから存在しないEnvironmentを参照した場合の作成動作。
- [Vercel環境変数](https://vercel.com/docs/environment-variables): Production、Preview、Developmentなどの環境ごとの変数スコープ。
- [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys): 本番プロジェクトのservice role keyの確認場所と権限。
- [Supabase CLI reference](https://supabase.com/docs/reference/cli/introduction): local status、start/reset/stop、linked migration listing、`db push --dry-run` のsyntax。ProjectとCIはSupabase CLI 2.108.0を使用します。
- [GitHub Actions job conditions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-jobs-with-conditions): 条件付きjobの省略と、固定名の最終status checkについて。

## 読み取り専用のbranch設定確認（2026-10-09、PR #53）

Vercel CLI 54.18.6のGET APIで両projectの設定を読み戻しました。外部設定は変更していません。

| Project | Production Branch | Ignored Build Step | 読み戻した配備例 |
| --- | --- | --- | --- |
| `care-record` | `main` | `if [ "$VERCEL_ENV" = "preview" ]; then exit 0; else exit 1; fi` | Production `main`: READY、Preview `feature/issue-63-account-notifications`: CANCELED |
| `care-record-staging` | `main` | `if [ "$VERCEL_ENV" == "preview" ]; then exit 1; else exit 0; fi` | Production `main`: CANCELED、Preview `feature/issue-63-account-notifications`: READY |

フィルターはbranch接頭辞ではなく環境で判定するため、`codex/issue-*` をProductionへ振り分けません。worker公開前の個別配備抑止は `scripts/codex/lib/publication.mjs` と `vercel.json` で確認しました。`staging` は両projectのProduction Branchではありません。両projectの環境変数一覧も値を表示せず確認し、branch限定の `gitBranch` 参照はありませんでした。両projectのcustom environment専用一覧も空でした。確認したVercel設定に `staging` branchの参照はありませんが、その他外部サービスからの全参照は未確認であり、削除可能とは判断しません。

GitHub API（GraphQL）で `deleteBranchOnMerge`（RESTの `delete_branch_on_merge` 相当）はtrue、remote branchは全ページ取得で16本と確認しました。過去25本の削除については旧PR本文の報告以外に操作日時・対象全件の証跡がなく、実績未確認です。

2026-10-09にContext7 `/vercel/vercel` でProduction Branch、Preview、Ignored Build Step、`git.deploymentEnabled` の現行仕様を確認しました。未指定branchは自動配備が有効になる仕様のため、workerの現在branchに対するfalse確認を省略しません。
