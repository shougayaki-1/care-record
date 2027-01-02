# R1 (#852) 提供記録の既存経路
基点: d284ab568f6f0f12d6dbe0e8cecd5a618c0c1ddf

## 現行契約の範囲内で提供
- 新規の正式記録は既存 `/app/record`。資料取込用の `get_record_form` は既定項目であって利用者固有正規フォームではない。
- 既存の `get_record` から実際に取得された記録・利用者IDに限定して既存 `/app/record/[clientId]?reportId=[recordId]` に案内する。状態により下書き・承認待ち・差戻し・承認済みの次操作を区別する。現在のWeb事業所・認可を再確認する。
- 下書き/承認済み: `get_record_edit_template` で最新版・全項目・利用者固有フォームを取得し、確認済み変更だけを既存 `prepare_record_edit` へ渡す。Web本人確認を経て `get_record_edit_result` を照会する。
- `updated` は下書き保存、`correction_proposed` は訂正案保存。正式提出や原本訂正の完了とは区別する。作成結果不明時は再作成しない。
- 承認待ち/差戻し: 現行編集RPCは draft/approved のみ。既存Web画面で修正・再提出を行う。
- AI資料候補は正式記録とは区別する（R2担当）。

## 根拠
`20261108000008_mcp_record_edit_template.sql`, `20261108000004_mcp_record_edit_confirm.sql`, `20261108000007_mcp_record_edit_public_rpc.sql`,
`20261029000003_mcp_record_read.sql`, `src/app/app/record/[clientId]/recordBaselineBoundaries.test.tsx`,
`src/app/app/mcp-record-transition/[id]/page.tsx`。

## 残存・受入
新しいMCP正式登録/提出/再提出のRPC、権限拡張、DB変更、Web本人確認廃止は実施していない。
直接Appsでの新規入力、未承認・差戻し編集/再提出は未成立。
この候補は既存MCP経路とWeb案内の改善であってR1の全面完了ではない。
正式R1受入には合成事業所で実際のWeb処理、版・履歴、権限差異、再提出の照合が必要。
この段階の試験は合成SDKのtool handler、既存contractテスト、Deno型検査のみ。実際のDB・ホスト・本番は未接続。

## 対象利用者の正式フォーム取得（追加API候補）
`get_record_form` の任意 `client_id` 指定時だけ、既存MCP記録読取の外部AI提供許可・OAuthに加え、利用者の通常閲覧/記録作成権限を同時に確認し、現在のフォーム定義を返す。
担当外・別事業所・未許可・不正な定義・異なるIDは拒否。エラーを既定フォームとして扱わない。正規Webと同じ既定定義を使うのは、許可された利用者の個別定義が存在しない場合だけ。明示空配列は空のまま、Webで別処理される4項目も同様に除外する。既存の紙資料取込モードは変更しない。
既存AI候補は原本資料の照合を前提とし、資料なしの自然言語入力には流用しない。
新規正式登録・再提出は実在の本人確認をサーバーが証明できる契約が必要。現行AppsのクリックやOAuthのみを正式意思の代替としない。既存Web保存の動的必須項目とスタッフ別交通費の検証を省略する直接RPC grantも行わない。

追加APIはEdge合成ハンドラとDeno検査を通過。DB認可試験 `mcp_record_form_read.test.sql` を追加したが、隔離DB未接続のため未実行。正式処理の合成事業所受入はなお未完了。
