# CareRecord MCP統合刷新｜最終設計（製品実装なし）

**正本**：decision-source.md（人間の18機能群・Q1〜Q100）と decision-changes.md（最終統括判断、Q99最新方針）。過去の統合案は省略された選択肢の「左記」を説明する補助であり、正本や最新業務仕様に優先しない。2027-01-01 JST、main daddc8e397dde2900fc66e4d0cc329ced2399b01。既存V5/通常版勤怠給与を保持。

## 決定
- 全18群・全100問を維持。P0 2・P1 13・P2 3。初回最小高価値Aから、段階全面Bの採用範囲へ。
- L6のMCP Apps正式処理は既存業務の本人意思・正規認可・固定対象/版・結果の成立を確認。必要時公式Webで正規処理/結果再読。正式処理・自律処理を混同しない。
- 既存公開・業務ロジック・原本・履歴、権限/外部AI処理許可と安全な停止を保持。機能と正式確認契約は業務単位で再利用し、全面刷新を目的にしない。
- 現在は設計資料/Issueのみ。コード・DB・本番・自動実装キューの変更なし。

## 参照順
1. [客観的独立評価](pre-design-objective-review.md)・[全100問評価](decision-review-q001-q100.md)・[決定変更履歴](decision-changes.md)・[原決定](decision-source.md)。
2. [18機能群・優先順位](feature-priority-review.md)・[第3/4次全523観点対応](feature-traceability.md)・[開発規模](implementation-scope-comparison.md)・[担当](agent-allocation-review.md)。
3. [ツール設計](mcp-tool-design.md)・[MCP Apps](mcp-apps-design.md)・[認可と正式処理](authorization-and-formal-processing.md)・[AI固有機能と既存資産](ai-native-and-reuse.md)。
4. [実装ロードマップ](implementation-roadmap.md)・[受入計画](acceptance-and-release.md)・[Dots指示](dots-implementation-prompt.md)・[Codex補完/引継ぎ](codex-handoff-prompt.md)・[設計独立監査](final-design-audit.md)。
5. モックの合成挙動は業務仕様を制定しない。 [設定支援7体験](mocks/settings.html) と [代表業務の統合モック](mocks/integrated.html) は実際の処理や本人確認が成立したことを示さない。[既存#725の資料/PR #726](https://github.com/shougayaki-1/care-record/pull/726) のマニュアル/承認モックは重複保存しない。

正式仕様との矛盾がある場合、[AGENTS.md](../../AGENTS.md) と [通常版確定仕様](../attendance-normal-update-spec-20261231.md)・[既存業務の正本](../system-decisions.md) のデータ保全・計算・認可・監査を維持。実装着手時に最新main・V5統合PRの共有契約だけ局所確認。全調査を再実施しない。外部提供や本人確認の技術成立が未確認の場合、作業を製品完了扱いしない。今回作成の設計は実装許可や本番有効化ではない。

## GitHub実装計画
親 [#850](https://github.com/shougayaki-1/care-record/issues/850)・[19実装単位の登録済みIssue索引](issue-index.md)。実装開始は別途指示。
