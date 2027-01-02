# CareRecord V2 操作ガイドと作業画面のモック

2026年12月29日に作成した2つの操作モックのソースです。基準は [main の ad1d8e70](https://github.com/shougayaki-1/care-record/commit/ad1d8e70f932de07496d97a7e3994bc5bab01867) です。画面上の事業所、職員、利用者、記録はすべて架空です。アカウント、APIキー、データベース、ネット接続は不要です。

## 手元で動かす

フォルダ構成を保ち、ブラウザで `guide/index.html` または `assistant/index.html` を開きます。手順の直リンクを試す場合はリポジトリ直下で次のコマンドを実行します。

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory docs/mocks/manual-v2
```

| 確認したいこと | ローカルの開始画面 | 操作例 |
| --- | --- | --- |
| 操作ガイド | [休憩の入力](http://127.0.0.1:8765/guide/#break/2) | 休憩の終了を12時45分にして勤務を分け、訂正前後の実働を確認する |
| 検索と練習 | [一括承認](http://127.0.0.1:8765/guide/#approve/1) | 対象を追加し、2件選択中の表示と確認画面を照合する。検索欄で「先月の記録が出ない」も試す |
| 画面連動 | [提供記録一覧](http://127.0.0.1:8765/assistant/) | 「操作ガイド」タブから「一括承認」を検索し、「画面上で案内する」を選ぶ。行を選択して案内先の変化を確認する |
| 会話カード | [チャット](http://127.0.0.1:8765/assistant/) | 「今月の未承認の記録を確認したい」→「その中で入力漏れがあるものを教えて」→「この3件を差し戻したい」の順に送る。9件から3件へ絞った後の確認案を見る |

作業画面の変更はメモリ内だけに反映され、再読み込みで初期化されます。操作ガイドの「保存したガイド」はそのブラウザのローカルストレージにガイドIDを保存します。試用時も実際の個人情報は入力しないでください。

## 実装時に参照する箇所

| Issue | 主なソース | 製品に反映する範囲 |
| --- | --- | --- |
| [#723 業務マニュアル](https://github.com/shougayaki-1/care-record/issues/723) | [18本・60ステップの台本](guide/guides.js)、[練習画面](guide/screens.js)、[検索・進行・直リンク](guide/app.js)、[表示](guide/style.css) | 目的検索、該当手順の直接表示、合成データでの練習、FAQ。手順IDと公開範囲はIssueの共通仕様に従う |
| [#724 画面連動型パネル](https://github.com/shougayaki-1/care-record/issues/724) | [パネル・6本の案内](assistant/app.js) の `manualPage`、`guideResults`、`tours`、[作業画面](assistant/ui.js)、[レイアウト](assistant/style.css) | 操作ガイド部分を採用する。製品側のチャット、画面の自動切替、フィルタ変更や入力代行は対象外。実画面の選択や入力を保つ |
| [#725 MCP Apps](https://github.com/shougayaki-1/care-record/issues/725) | [会話カード](assistant/chat.js) の `monthSummary`、`draftAction`、[架空データと状態変化](assistant/model.js) | 対話は外部ホストが担当。実際のMCPへ接続し、共通理由1件の差戻し案とCareRecordでの本人確認を使う |

この試作のチャットは定型処理です。モデルやMCPへの接続、認可、監査、実際の記録変更は行いません。モックには行ごとの差戻し理由や画面内での模擬確定があります。製品の動作や受入条件は各Issueと実装時点のCareRecordの権限・業務仕様を参照します。

HTML・CSS・JavaScriptは試作時の2サイトを個別に起動できる構成で収録しています。[ガイドの入口](guide/index.html) と [作業画面の入口](assistant/index.html) は相対パスで動きます。両フォルダの `guides.js` は同じ内容です。アプリでは #723 の共通データに集約し、この資料を本番から直接読み込まないでください。

## モックの確認

リポジトリ直下でNode.jsの標準機能だけで実行できます。

```sh
node docs/mocks/manual-v2/tests/guide.mjs
node docs/mocks/manual-v2/tests/assistant.mjs
```

[操作ガイドのテスト](tests/guide.mjs) は手順ごとの操作対象、検索、リンク先、時刻の入力、両サイトの台本の一致を確認します。[作業画面のテスト](tests/assistant.mjs) は43の質問例、対象件数、処理案、版の変化、初期化などを確認します。これらは合成データを使ったモックの検証です。実際の業務画面・MCP接続の検証は各Issueで実施します。

6件の資料レビュー指摘に対する[ブラウザ回帰](tests/assistant-browser.cjs)は、ローカルのPlaywrightとChromium／WebKitが利用できる検証環境で任意に実行できます（製品CIへの追加は不要）。既存HTMLのスクリプトとスタイルを空ページに展開し、外部通信を遮断して架空データだけを操作します。

```sh
node docs/mocks/manual-v2/tests/assistant-browser.cjs
```

日付範囲と選択対象の整合、未保存入力の破棄確認、否定表現、勤務訂正の確認対象、帳票の閲覧専用詳細、受付期間外の下書き拒否と有効な未完成下書きの保存を検証します。
