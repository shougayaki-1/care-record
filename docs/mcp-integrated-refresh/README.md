# CareRecord MCP統合刷新｜最終設計（製品実装なし）

**正本**：decision-source.md（人間の18機能群・Q1〜Q100）と decision-changes.md（最終統括判断、Q99最新方針）。過去の統合案は省略された選択肢の「左記」を説明する補助であり、正本や最新業務仕様に優先しない。2027-01-01 JST、main daddc8e397dde2900fc66e4d0cc329ced2399b01。既存V5/通常版勤怠給与を保持。

## 2027-01-02 18:48 JST 実装着手時の基準（最新追補）

- 最新mainは [d0f1dabc](https://github.com/shougayaki-1/care-record/commit/d0f1dabc6c21c70cebb3fba31c2a44e719ad691d)。製品の勤怠給与UX第3版 [#876](https://github.com/shougayaki-1/care-record/pull/876)、全体UXの設計正本 [#877](https://github.com/shougayaki-1/care-record/pull/877)（資料のみ）、製品の横断残差 [#878](https://github.com/shougayaki-1/care-record/pull/878) はmain統合済み。UI製品の最新本番は #878 のmainでReady・health正常、正式CI成功（[run 53276416080](https://github.com/shougayaki-1/care-record/actions/runs/53276416080)、13成功/3既定skip・PC/スマホE2E4/4）。出典：[親 #836 の18:38配備結果](https://github.com/shougayaki-1/care-record/issues/836)。これはUIの配備・合成受入の証跡であり、MCP刷新の本番提供・実取引・実機検証の証明ではない。
- #837〜840・#842 は完了Close。#841・#843（親#836もOpen）は実機・一般設定の実幅・SPA内Backの未保存保護、手順非提示の代表業務等の未確認のみ保留。Web実装自体は配備済みで再実装の対象外。X1〜X3の別承認境界も維持する。[承認済みV3](../attendance-payroll-workflow-ux/v3/README.md)、[業務体験優先のUX正本](../ui-operation-layout/README.md)、[Materialの正本](../ui-system.md)を参照し、Webの画面構造をMCP Appsに複製しない。
- 登録数は静的ソース36、現時点のDots接続宣言35。両集合を照合した差はソースにのみ存在する `get_attendance_review` 1件（接続宣言側の余剰0）。旧設計基点 daddc8e3 と現main d0f1dabc の `supabase/functions/care-record-mcp/index.ts` のGit blobはともに `795ef041127bd4722b0e7aa64527ea69d13f1c95`。未掲出の原因、実配備版・ホスト契約・OAuth/本人確認・実権限での動作は未確認としてM0で確認する。接続宣言数は接続/全ツール実行を証明しない。
- 18:48の実装開始指示を受けた後も、既決Q1〜100、18機能群、19実装単位、優先度・安全条件を変更しない。P0のM0/#316とM1/#725から既存資産を再利用し、後続を契約成立に応じ並行準備する。UI統合PRとの待機は解消し、最新のWeb正規処理・権限・復帰契約を各担当が局所照合する。今回の設計PR #864 は資料のみで、製品実装PR、DB、権限・業務設定、本番配備、外部AI提供や実操作の許可を追加しない。既存実行制約と別承認を維持。
- 2027-01-01の評価、固定コミットへのリンク、旧Issue/PR状態は当時の根拠として残す。最新の実装基準・競合・着手順にはこの追補と[ロードマップ追補](implementation-roadmap.md#2027-01-02-1848-jst-着手時の基準と-web-競合解消)を優先する。

## 決定
- 全18群・全100問を維持。P0 2・P1 13・P2 3。初回最小高価値Aから、段階全面Bの採用範囲へ。
- L6のMCP Apps正式処理は既存業務の本人意思・正規認可・固定対象/版・結果の成立を確認。必要時公式Webで正規処理/結果再読。正式処理・自律処理を混同しない。
- 既存公開・業務ロジック・原本・履歴、権限/外部AI処理許可と安全な停止を保持。機能と正式確認契約は業務単位で再利用し、全面刷新を目的にしない。
- 2027-01-01の設計・Issue再編ではコード・DB・本番・自動実装キューを変更しなかった。最新の着手範囲は上記追補に従う。

## 参照順
1. [客観的独立評価](pre-design-objective-review.md)・[全100問評価](decision-review-q001-q100.md)・[決定変更履歴](decision-changes.md)・[原決定](decision-source.md)。
2. [18機能群・優先順位](feature-priority-review.md)・[第3/4次全523観点対応](feature-traceability.md)・[開発規模](implementation-scope-comparison.md)・[担当](agent-allocation-review.md)。
3. [ツール設計](mcp-tool-design.md)・[MCP Apps](mcp-apps-design.md)・[認可と正式処理](authorization-and-formal-processing.md)・[AI固有機能と既存資産](ai-native-and-reuse.md)。
4. [実装ロードマップ](implementation-roadmap.md)・[受入計画](acceptance-and-release.md)・[Dots指示](dots-implementation-prompt.md)・[Codex補完/引継ぎ](codex-handoff-prompt.md)・[設計独立監査](final-design-audit.md)。
5. モックの合成挙動は業務仕様を制定しない。 [設定支援7体験](mocks/settings.html) と [代表業務の統合モック](mocks/integrated.html) は実際の処理や本人確認が成立したことを示さない。[既存#725の資料/PR #726](https://github.com/shougayaki-1/care-record/pull/726) のマニュアル/承認モックは重複保存しない。

正式仕様との矛盾がある場合、[AGENTS.md](../../AGENTS.md) と [通常版確定仕様](../attendance-normal-update-spec-20261231.md)・[既存業務の正本](../system-decisions.md) のデータ保全・計算・認可・監査を維持。実装着手時に最新main・統合済みWebの共有契約と進行中のMCP実装PRだけ局所確認。全調査を再実施しない。外部提供や本人確認の技術成立が未確認の場合、作業を製品完了扱いしない。今回作成の設計は実装許可や本番有効化ではない。

## GitHub実装計画
親 [#850](https://github.com/shougayaki-1/care-record/issues/850)・[19実装単位の登録済みIssue索引](issue-index.md)。実装開始時の基点と範囲は上記追補を参照。
