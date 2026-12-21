# E2Eの分割試験：テスト集合の照合

[#395](https://github.com/shougayaki-1/care-record/issues/395)で将来のA/Bを行う際に、モバイルまたはデスクトップの既存全量テストと、候補の全シャードが同じケースを実行したことを点検します。この手順は検証用の既存レポートを読むだけで、ブラウザ・アプリ・Supabase・GitHub Actionsは起動しません。必須CIや保護ルールは変更せず、ここで合格してもマージ条件にはなりません。

## 入力と確認

将来の承認済みのA/Bで、同一候補SHA・lockfile、同じPlaywright・ブラウザ・ランナー・合成フィクスチャに揃えます。保存するのは [Playwright JSON reporter](https://playwright.dev/docs/test-reporters#json-reporter) の全件レポートで、失敗ケースだけを出したレポートは使いません。

- 基準は、対象プロジェクトを1つに指定した分割なし・1 worker・1 repeatの通常全量成功レポート。
- 候補は、同じ1プロジェクト・1 worker・1 repeat・リトライ設定を使う全シャード（2〜8件、各16MiBまで）。シャードごとに使い捨てSupabaseと合成データを用意し、同じMac内で現行ランナーを同時起動しません。現行のローカルランナーや必須CIにシャードのオプションは追加していません。
- 生レポートは非共有のローカルディレクトリに保持し、コミットしません。レポートだけでは同一SHAや環境分離を証明できないため、A/Bの実行記録で別に照合します。

```sh
node scripts/testing/e2e-shard-evidence.mjs \
  /tmp/baseline.json /tmp/shard-1.json /tmp/shard-2.json
```

不足・重複シャード、ケースの欠落・重複、想定結果・skipの変化、失敗や新たなflake／リトライ、異なるプロジェクト・Playwright版・設定があると終了コード1です。出力は件数とPlaywright区間の時間だけです。最長シャードと合計は、GitHubの待機時間、依存取得、Supabase、Next.jsビルドやレポート転送を含みません。全体の短縮、総runner分、flake再発率は承認済みの実行を繰り返して別に測定します。

合成JSONだけを使う回帰テスト：

```sh
node --test scripts/ci/e2e-shard-evidence.test.mjs
```
