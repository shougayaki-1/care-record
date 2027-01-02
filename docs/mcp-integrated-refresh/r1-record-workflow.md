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
