# MCP シフト変更案（#177）

`propose_shift_change` は確認済みの事業所・シフト・スタッフ ID と、タイムゾーン付き開始・終了日時を受け取り、現在のシフト、指定した1人と日時の案、別シフトとの重複、利用者の担当登録を返す。対象シフト自身は重複から除く。取消・削除済みは対象外、隣接する時間は重複しない。日時は最大24時間。担当登録がない場合も適合性を断定せず、勤務予定、移動、資格、区間や他の担当者への影響を要確認とする。

この結果は提案であり、シフト、担当、Google予定を変更しない。区間の再配置や他の担当者の変更案は生成しない。変更実行前に別途最新状態を確認する。シフトと人物検索の事業所設定、OAuth・所属、シフト全件閲覧権限を DB で確認し、部分閲覧は拒否する。削除・取消済みや他事業所の対象は返さない。

Context7 は利用枠上限のため、2026-10-29 に Supabase の [DB関数](https://supabase.com/docs/guides/database/functions)・[RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) 公式資料を参照した。PR #205 時点では実環境への migration・MCP 関数配備・実認証試験・機能有効化を実施していない。後続の証跡は下表を参照。

## 合成 DB 試験の範囲（#313）

- 既存の [pgTAP 試験](../supabase/tests/mcp_shift_read.test.sql) は、担当登録、変更前のシフト ID、別シフトのシフト単位担当との重複、対象の開始時刻を検査する。区間の重複と隣接の従来の検査は、スタッフ空き時間 RPC が対象だった。
- #313 では同じ合成事業所・スタッフ・シフトを使い、提案対象自身の重複区間を除外するケースと、別シフトの区間に重なる場合の `overlap`、その区間の終了時刻から始まる場合の `needs_confirmation` を提案 RPC で検査する。
- この試験の入口は、合成の OAuth セッションと事業所内の全件閲覧権限を使った DB RPC。DB 試験の実行結果はこの PR の CI を参照。MCP のツール定義の検査、実 OAuth・配備済み MCP クライアントの動作とは区別する。


## シフト関連機能の確認状況（#313、2026-12-20）

「本番」は #170・#172・#173・#184 の **2026-11-23 の記録**。テスト用事業所での過去の成功を指し、現在の有効化状態や運用事業所への公開を保証しない。

| 操作 | 実装・合成試験の証跡 | 認証済み本番・外部連携 |
| --- | --- | --- |
| シフト一覧・詳細、人物検索 | [#172](https://github.com/shougayaki-1/care-record/issues/172)・[#173](https://github.com/shougayaki-1/care-record/issues/173) | 一覧・同一シフトの詳細、架空のスタッフ・利用者の名前検索を記録。同名候補の動作は合成 DB のみ。 |
| 割当候補・空き時間 | [PR #204](https://github.com/shougayaki-1/care-record/pull/204)／[#176](https://github.com/shougayaki-1/care-record/issues/176) | 個別ツールの認証済み本番実行は未確認。 |
| 保存しない単件シフト変更案 | [PR #205](https://github.com/shougayaki-1/care-record/pull/205)／[#177](https://github.com/shougayaki-1/care-record/issues/177) | 個別ツールの認証済み本番実行は未確認。確認付き更新の成功記録をこの提案ツールの成功とは扱わない。 |
| 確認付きの作成・更新・取消 | [PR #207](https://github.com/shougayaki-1/care-record/pull/207)・[PR #216](https://github.com/shougayaki-1/care-record/pull/216)・[PR #217](https://github.com/shougayaki-1/care-record/pull/217) | [#170](https://github.com/shougayaki-1/care-record/issues/170) にテスト用事業所での成功記録。外部 Google カレンダーへの反映はこの記録から確認できない。 |
| 一括提案・選択適用 | [PR #223](https://github.com/shougayaki-1/care-record/pull/223) | [#184](https://github.com/shougayaki-1/care-record/issues/184) にテスト用事業所で2件中1件を選択適用した記録。外部 Google カレンダーへの反映は未確認。 |

次に確認する場合は、別途承認されたテスト用事業所と合成シフトだけを使い、空き時間と保存しない変更案を各1回、認証済み MCP クライアントで実行する。期待する空き・重複の判定と、提案前後のシフト不変を記録する。Google 同期が必要になった場合は、別承認の専用カレンダーで既存の変更操作を一つ選び、状態表示とは別に予定側の反映を確認する。本 PR では外部接続、機能有効化、配備を行わず、未確認事項を残す。

## Edge入口の合成回帰

正本の [Edge入口](../supabase/functions/care-record-mcp/index.ts) を読み込み、合成SDKで実際に登録された
二つの読み取りコールバックのみを実行する[回帰試験](../scripts/security/mcp-shift-read-entry.test.mjs)を追加した。
空き時間の既定ページと対象利用者を指定したページ、変更なしの候補確認・重複ありの候補確認について、タイムゾーンを
含む引数、構造化応答とテキスト応答、要確認事項がそのまま渡ることを確かめる。書き込み用のRPCを呼ばないことも
確認する。対象がない場合の `proposal: null` と、正常に取得した空の候補ページをそのまま返す。
RPCエラー・通信の失敗・契約と異なる応答は、接続エラーとして扱い、自動再試行はしない。実OAuth・実DB・Google同期・配備済みクライアントの証跡ではなく、DBの判定自体は既存pgTAPが担当する。

    node --test scripts/security/mcp-shift-read-entry.test.mjs

## 読み取り結果の照合

変更案は指定シフト・事業所・スタッフと結果が一致する場合だけ返す。割当候補は指定ページの位置・上限・件数と各行の状態を照合する。結果が矛盾した場合は固定の接続エラーとし、正常な候補なし（空ページまたは変更案の `null`）と区別する。正常結果の日時の精度や追加項目はそのまま保持し、変更・割当・Google同期は行わない。

操作別の権限、認証済み試験の範囲と未確認事項は[シフト検証表](mcp-shift-evidence-313.md)を参照。
