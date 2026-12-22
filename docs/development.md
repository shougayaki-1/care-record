# 開発環境

## セットアップ

Node.js 24、npm、Docker を用意し、次の順にローカル環境を起動します。

```sh
npm ci
npx --yes supabase@2.108.0 start
npx --yes supabase@2.108.0 db reset
```

`.env.example` を `.env.local` にコピーします。`APP_ENV=local` にして、
通常の開発では `EXTERNAL_INTEGRATIONS_ENABLED=false` を使います。ローカル
Supabase が表示する API URL、`ANON_KEY`、`SERVICE_ROLE_KEY` を
`NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY`、
`SUPABASE_SERVICE_ROLE_KEY` に設定します。URL とキーは次のコマンドで確認できます。

```sh
npx --yes supabase@2.108.0 status --output env
```

`.env.local` はコミットしません。ホスト済み Supabase のキーをローカル開発や
E2E に使用しないでください。ローカルスタックを止める場合は
`npx --yes supabase@2.108.0 stop --no-backup` を実行します。

```sh
npm run dev
```

E2E のデータ準備とテスト手順は[テスト手順](testing.md)を参照してください。

## マイグレーション

- 新しい変更は `npx --yes supabase@2.108.0 migration new <name>` で新規ファイルに追加します。
- 共有環境へ適用済みの migration や `supabase/migrations/old/` の歴史的
  アーカイブを編集・削除しません。
- ローカルでは `npx --yes supabase@2.108.0 db reset` で空の状態から再構築します。
- Staging と Production への手動適用手順、Project ref の確認、dry-run、
  バックアップ確認は[デプロイ手順](deployment-runbook.md)に従います。
- RLS と権限の変更は `.claude/rules/supabase.md` の実装ルールにも従います。

### Supabase CLI のローカルファイル

`node scripts/ci/check-supabase-cli-tracking.mjs` は Git インデックスから
追跡中の `.temp` と `.branches` のパス名だけを表示します。`supabase/.gitignore` の `.temp`
と `.branches` は、`supabase/` 配下の入れ子にも適用されます。既存の追跡は残ります。

`supabase/.temp/postgres-version` は[監査切替の復元検証](audit-cutover-runbook.md)で
参照する DB イメージの指定です。また、使い捨て認可 fixture はリンク状態を示す
ファイルの有無を確認します。現行・手動適用・履歴の SQL は検査の対象外です。

明示的に検査する場合は `node scripts/ci/check-supabase-cli-tracking.mjs --check HEAD`
を使います。PR では base、main への push では直前のコミットを比較元に指定し、
必須 CI の「Select checks」で同じ検査を実行します。生成コピーのルート（`ai_context_output`、大文字・小文字違いやファイル自体を含む）を強制追加しても、
追跡されていれば拒否します。生成物のパスや本文は表示しません。比較元が取得できない場合は失敗とし、
未検査のまま成功扱いにはしません。検査は比較元とインデックスの差分を調べ、`.temp` と `.branches` 自体や配下の追加・変更（大文字・小文字違いを含む）と、DB イメージ指定の削除を検出します。
既存の DB イメージ指定の内容更新と、棚卸し済みの17候補の追跡解除だけを許可します。未知の一時ファイルや `.branches` は、参照を確認するまで追跡解除も検査で止めます。
このコマンドはファイル本文を読み取らず、インデックスや作業ツリーも変更しません。
既存の追跡ファイルの解除や履歴変更は、この手順では行いません。

整理前の確認には `node scripts/ci/check-supabase-cli-tracking.mjs --check-cleanup-ready`
を使います。既知の17候補だけがDBイメージ指定とともに追跡され、候補がすべて
インデックスと一致する追跡済みの `supabase/.gitignore` で無視されることを確認します。Git が通常のチェックアウトで改行を LF から CRLF に変換した場合は許可しますが、端末固有の除外設定やインデックスにないルールでは成功としません。未知・欠落・無視されない候補があれば失敗し、CLI 一時ファイルの内容は読み取りません。
成功は追跡解除の可否やバックアップ済みを意味せず、作業ツリーや履歴は変更しません。

将来の追跡解除に先立ち、ローカルの CLI 状態を控える必要がある場合は、CLI を終了し、
対象の checkout で次を実行します。バックアップ先は **リポジトリの外にある、同期・共有されていない
私有ディレクトリの直下の未作成パス**を指定します（macOS/Linux）。接続情報を含み得るため、
バックアップ自体をコミット・アップロード・共有しません。

```bash
node scripts/ci/snapshot-supabase-cli-temp.mjs save "$HOME/care-record-cli-state-local"
# 同じcheckoutで、書き戻さずに控えの構造・所有者・権限と不足件数だけを確認:
node scripts/ci/snapshot-supabase-cli-temp.mjs verify "$HOME/care-record-cli-state-local"
# 将来の追跡解除後、同じ checkout に不足分を戻す場合のみ:
node scripts/ci/snapshot-supabase-cli-temp.mjs restore "$HOME/care-record-cli-state-local"
```

対象は現在の整理候補 17 パスのうち存在するファイルだけです。DB イメージ指定の
`supabase/.temp/postgres-version`、`.branches`、SQL、その他のファイルは処理しません。
既存のバックアップ先は再利用せず、復元は同じ checkout の欠けているファイルに限ります。
`verify` はマニフェスト以外の本文を開かず、控えの配置・所有者・権限・サイズと作業ツリー側の復元先の種類を検査します。
復元先にディレクトリ・シンボリックリンクなどがある場合は、正常な既存ファイルとして数えず失敗を返します。手で確認するための検査であり、既存ファイルは変更しません。
ファイル内容の一致や復元の完了を証明するコマンドではありません。
Git インデックスは変更せず、現在のファイルを上書きしません。保存成功が表示される前に中断した控えは使わず、別の未作成パスで取り直します。

## ブランチとデプロイ

CodexのIssue自動実装は `codex/issue-<番号>-<説明>`、手動機能開発は `feature/<説明>`、
Issueを伴わない保守は目的が分かる `docs/*`、`chore/*` などからPRを作成し、確認後に `main` へ
マージします。作業開始時点の最新 `origin/main` を基点とし、原則1 Issue = 1 branch = 1 PR、
作業中のbranch/worktreeの無断再利用禁止、マージ後の不要branch整理は[AGENTS.md](../AGENTS.md)に従います。常設の `staging` ブランチは必須ではありません。既存の Staging 用 Supabase と
Vercel Preview プロジェクトは、ホスト済み Auth・Storage・外部連携の動作確認に使います。Production と Staging の値は共有しません。

アプリは Vercel Git 連携でデプロイする方針です。データベースのマイグレーションは手動で
Staging、Production の順に適用し、Production では適用前に最新バックアップと
dry-run を確認します。変更の全手順と現在の外部設定状態は
[デプロイ手順](deployment-runbook.md)を参照してください。

## CI と運用

PR の基本 CI、変更パスに応じて実行する追加チェック、依存脆弱性と秘密情報の
スキャンを使います。変更別の実行条件と正確なコマンドは
[テスト手順](testing.md)にまとめています。

完全 DB backup、backup freshness、外形 health probe はアプリ配備と別の
定期運用です。成功実績は workflow 実行記録で確認します。運用の周期、障害対応、
現在の確認事項は[デプロイ手順](deployment-runbook.md)と
[バックアップ・復旧・BCP](compliance/backup-restore-bcp.md)を参照してください。
