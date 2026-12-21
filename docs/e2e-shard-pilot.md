# E2Eの分割試験：テスト集合の照合

[#395](https://github.com/shougayaki-1/care-record/issues/395)の試験手順です。比較コマンドは、モバイルまたはデスクトップの既存全量テストと、候補の全シャードが同じケースを実行したことを点検します。既存レポートを読むだけで、ブラウザ・アプリ・Supabase・GitHub Actionsは起動しません。必須CIや保護ルールを変更せず、ここで合格してもマージ条件にはなりません。

## 承認後のローカルMobile試験

このオプションは既定OFFで、既存の `critical`／`all` は無変更です。実行する場合は、[既存E2Eの手順](testing.md)に従い、**実データのない使い捨てローカル環境を使う試験として別途確認**してください。試験はMac/LinuxのローカルUnix Dockerソケットだけを許可し、CIおよび上書きDocker設定を拒否します。対象プロジェクト、worker数、リトライ、シャード数は変更できません。

1. 同一候補SHA・lockfile、同じNode・Playwright・Chromium・OS/runner条件で、dotenvのない専用checkoutを用意します。Docker、固定Supabase CLIと既存のブラウザが利用可能であることを確認します。
2. 下の基準コマンドを単独で実行。候補の2コマンドは**別々の同等な使い捨てホスト／VMのネットワーク名前空間と別checkout**で並列実行します。同じマシンやDocker daemonを共有しません。アプリは各名前空間の `127.0.0.1:3000`、Supabaseは毎回新しいprojectと個別ポートを使用。フィクスチャの定義は揃えますが、アプリ成果物、DB volume、seedやテストの実行状態、ブラウザの認証情報は共有しません。
3. 各実行で表示された `mobile-pilot-report:success` のJSONを私有ディレクトリに集め、比較します。合成のフィクスチャであっても生レポートは公開・コミットしません。失敗と表示されたレポートを成功証跡には使いません。

```sh
# 基準（単独）
node scripts/e2e/run-local.mjs --local-mobile-pilot baseline
# 候補（2つの独立した名前空間で並列）
node scripts/e2e/run-local.mjs --local-mobile-pilot 1/2
node scripts/e2e/run-local.mjs --local-mobile-pilot 2/2
```

ローカルの一時ディレクトリに排他的なロックを取り、同一の一時ディレクトリを使う並行パイロットを拒否します。強制終了でロックが残った場合は、既存pilotとその使い捨て環境が終了したと確認できるまで次を開始しないでください。

## レポートと計測

入力は [Playwright JSON reporter](https://playwright.dev/docs/test-reporters#json-reporter) の全件レポートです。基準は単一プロジェクト・分割なし・1 worker・1 repeatの成功レポート。候補は同じプロジェクト・Playwright版・リトライ設定で実行した全シャード（2〜8件、各入力16MiBまで）です。失敗ケースだけを出したレポートは使いません。レポートだけでは同一SHAや実行環境の分離を証明できないため、実行記録で別に照合します。

```sh
node scripts/testing/e2e-shard-evidence.mjs \
  /tmp/baseline.json /tmp/shard-1.json /tmp/shard-2.json
```

不足・重複シャード、ケースの欠落・重複、想定結果・skipの変化、失敗や新たなflake／リトライ、異なるプロジェクト・Playwright版・設定があると終了コード1です。出力は件数とPlaywright区間の時間だけで、GitHubの待機、依存取得、Supabase、Next.jsビルドやレポート転送は含みません。

試験を承認されたら、まず同じSHAの基準と候補を各1回通しケース集合・終了コードを確認します。その後cold/warm条件を分けて繰り返し、基準の開始→完了と候補の両シャード開始→最後の完了、合計runner時間、既存 `e2e:*` フェーズ、失敗・リトライ、SHAを記録します。少数サンプルでp90や本番短縮率を確定しません。比較には同じ初期条件で取得した記録だけを使います。

合成JSONだけで比較器を、ポート・全外部コマンドを差し替えた合成試験でランナーを検証できます。

```sh
node --test scripts/ci/e2e-shard-evidence.test.mjs scripts/e2e/local-mobile-pilot.test.mjs
```

## 12/21の承認済み比較（この試験ブランチのみ）

この試験のDraftはマージ対象外です。初回はGit checkoutの認証後処理で停止し、試験は始まりませんでした。専用workflowは、追加承認後の #399 の元のheadからの更新に限り、初回のsynchronizeイベントで実行します。認証情報なしのGitでマージ候補と両親を照合し、条件に一致しない更新と再実行は対象外です。GitHubの標準Ubuntu runner 3台で同じ不変のマージ候補・Node 24.12.0・Supabase CLI 2.108.0・Playwright 1.61.1を使い、baseline、1/2、2/2をそれぞれ独立に起動します。キャッシュは共有せず、失敗や不足時は比較不成立とし、自動で再実行しません。必須CIは従来どおり別に動作します。専用workflowは生ログ・Playwright結果・トレースをアップロードせず、個々のケース識別子・状態と時間の検証に必要な項目だけを出力します。
