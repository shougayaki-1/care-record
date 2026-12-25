# #455 実働正本に接続した永続変更受領（第1段・480）

対象は #281 第9〜11節、#455 の「変更の持続的な検知」「旧版の確定直前の再照合」の前半。既存の比較/算定候補・本人月表示・締め・給与・提供記録を置き換えない。新しい公開機能、worker、ジョブ、結果採用はない。V2の既定OFFを維持し、通常V1保存・同期・通知のテーブルにtriggerを追加しない。既存V2正規書込が実際に成立した時だけ、それと同じDBトランザクションで内部受領を残す。

## 接続した発行元

| 元の不変正本（既存DB） | 変更起点 | 受領キーとscope |
| --- | --- | --- |
| #214 本人手入力初回提出 | INSERT | 元revision、そのrowの正本scope |
| #216 初回独立審査 | INSERT（承認/差戻し） | 元version、FKの初回提出scope |
| #250 訂正履歴 | INSERT（提出/取下/承認/差戻し） | 元version、FKの初回提出scope |
| #220 明示非勤務 | 確認/取下INSERT | 確認revision／取下case UUID、FKの非勤務case scope |
| #390–392 訪問勤務・明示非勤務 | 本人提出/訂版、独立確認/差戻しINSERT | 各revision、本人提出scopeまたは審査FKの本人提出scope |

全7テーブルは既存private・追記専用要件を維持する。手入力の未承認・訪問の差戻しも「変更があった」だけであり、実働、承認済み、0秒または給与結果を意味しない。#220の人間確認前の受付case作成は確定実働源ではないため、確認/取下を捕捉する。参照先はFKで一意、列の読み取りはscope・出典キーだけ。子行が重複して持つ組織/対象/日/世代とFK親、訂正の基底・前版、および訪問前版の対象日scopeが不整合なら、正しい親scopeと誤記せず元書込を拒む（既存の正規writerが満たす条件）。actor、本文、理由、勤務区間、時間数、認証、給与、利用者情報を複製しない。

`private.attendance_v2_actual_change_receipts` は source_kind と元の不変キー、organization/employer/office/worker、JST日、mode世代、受領時刻だけ。既存元行にたどるためのプライベート識別子であり、ユーザー向けの処理ID・認可情報・業務監査記録ではない。business auditは元の正規書込の監査をそのまま維持する。内部受領は業務行と同じトランザクションの追記のみで、同じ受領を別の監査イベントとして重複記録しない。

## 原子性・再送・権限

- 既存native行INSERT直後の受領も同じトランザクション。元の書込/監査がrollbackすれば受領もrollback。未コミット/失敗の業務行を処理済みと数えない。書込と受領のどちらかだけを失って成功扱いする経路はない。
- 元の不変primary/unique keyを種類ごとに使用。元書込の再送は既存idempotencyに従い、実際にINSERTされない場合は捕捉しない。内部で同一元キー・同一scopeを再観測しても既存受領を更新しない。異scopeの同一キーは整合性異常、元の取引も成立扱いにしない。
- 既存V2書込の実行権限だけを使う `SECURITY INVOKER` の内部trigger。対象表はRLS有効・強制、public/anon/authenticated/service_role/mcp_importにtable/function権限を付与しない。一般管理者、MCP、旧V1役割から直接見えるものは増やさない。既存RPCのACL、権限定義、配備設定・公開契約は変えない。移行後の元V2書込には固定件数の小さな受領INSERTと、必要な場合だけ既存FKの対象日scope読取が加わる。通常V1提供記録保存経路には追加処理なし。
- 一つのsourceを再計算依存表と結合したという証拠にはしない。日時やsequence番号を単調なcommit済みwatermarkと見なしてはならない（トランザクションのcommit順不同/rollbackあり）。将来の消費者は対象scope・出典種類/キーごとの受領と独立した採用証跡を照合し、単純な最大値cursorで未読を脱落させない。

## 完成前の残り（本差分に含めない）

1. このmigrationで既存行のbackfillはしない。適用時刻以前の実働や既存の古い結果の網羅性は証明しない。既存全件のscope・head照合と移行時点の受領開始境界を別途検証する。
2. V1提供記録の編集・承認状態・担当変更/削除、勤務予定・個人休日暦・規則・外部勤務、本人/代替アカウント・帰属・機能停止/再開と権限変更、給与契約/規程等のproducerは未捕捉。既存read-only 413/422の完全入力再読とfail-closedを維持。変更通知が無いことを最新性や網羅性の証明にしない。ここで範囲不明を勝手に無関係とみなさない。
3. 永続影響カタログ、日/週/月/給与期間の依存導出・旧新担当、scope別集約、仕事の割当/権限/再試行/漏れ照合、原子的最新版CAS、モード切替、正式採用、旧確定版不変の追加実証、保持期間・容量/性能と補正方針が別。未確認な法的境界を自動解決しない。既存の純契約と候補計算の再実装はしない。
4. 料金・インフラ選択・cron、実運用や費用発生・正式給与は未承認。保存数/滞留/容量等の非機微観測を設計してから運用へ。原因不明のoutbox不整合で結果確定を許さない。

## 検証

`supabase/tests/attendance_v2_actual_change_capture.test.sql` は隔離DB内の技術fixtureだけを使う。7trigger、private ACL/RLS、payload最小化、元FK scope、同日複数訂版、非勤務の受付と確定の分離、別scope、重複再送、矛盾拒否、トランザクションrollback、追記専用、監査への重複書込なしを検査する。合成SQLテストから真正人間承認や業務受入を認定しない。

合成既存247の停止済み物理コピーで、480のみ正順適用して248へ更新。厳密lint警告0、新pgTAP 32/32＋旧関連suite 88/88、旧277表のdigestおよび旧6676 catalog recordを保全。新しい空private table 1個、既存native sourceへのtrigger 7個、invoker関数8個など許容追加30 recordのみ。試験rollback後も同じdigest。公式public生成型は既存と完全一致。元DB/VMは変更せず、試験DBも正常停止（合成証跡SHA-256: 69ea633703a6f31140cbf2498fc27a591302de9ae1ed0d096fcd6007433c7f52）。空DBからの通常CIは別。正式候補または実業務全体の完成は主張しない。

設計根拠：PostgreSQL 17公式 [Trigger Behavior](https://www.postgresql.org/docs/17/trigger-definition.html)、[CREATE TRIGGER](https://www.postgresql.org/docs/17/sql-createtrigger.html)、[INSERT](https://www.postgresql.org/docs/17/sql-insert.html)。同一トランザクション／実際の変更行のAFTER trigger／競合時の非更新を利用し、DB上の実挙動は上記native試験で確かめる。
