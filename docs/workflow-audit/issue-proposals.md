# Issue・PRの重複確認と提案

GitHubのOpen Issue一覧（49件）と「復帰」「戻る」「コンテキスト」「フィルター」「再試行」「版競合」のOpen/Closed検索で照合。重複なしと断定する非全文検索ではない。整理・追記の候補のみ、Issueの起票や既存Issueの変更は実施しない。

| 施策 | 扱い |
| --- | --- |
| R-A1 既存提供記録で起点別の戻る／直接アクセスfallback | 既存#105/#112/#282の受入と照合。新規Issue案、一旦未起票 |
| R-A2 統計エラー時に月・タブ維持、古いCSVを止める | 明確な重複。Issue追加なし |
| R-A3 バックアップのkeyboard詳細と閉じた後の焦点 | #531 F-02の追加受入。共通DataTableの同種があるか先に確認 |
| R-A4 未保存表示・競合時の差分確認・失敗後の回復 | #110/#112/#291へ分離して検討、V1/V2を1本にしない |
| R-B1 WorkflowContextとルート・状態リゾルバ | 新規小Issue案。#105の既存復元を利用 |
| R-B2 CompletionActions・フォーカスと通知の原子境界 | #183/#315の契約を温存した受入追加候補 |
| R-C1 読取ドロワーと小画面の全画面モード | 明示設計/個人データ承認後。提供記録全部は扱わない |
| R-C2 管理者の連続審査ワークスペース | #291のV2は別branch、まず既存管理帳票の合成候補 |
| R-C3 締め前の保留解消ワークスペース | 勤怠V2の別管理。合算して先行着手しない |

### 併走する変更
- [#105](https://github.com/shougayaki-1/care-record/issues/105) の復元対象はフィルター。それを再実装せず、起点・ページ・focusに限定。
- [#512](https://github.com/shougayaki-1/care-record/issues/512) / [#516](https://github.com/shougayaki-1/care-record/pull/516) は同じ統計回復。追加Issue不要。
- [#291](https://github.com/shougayaki-1/care-record/issues/291) / [#513](https://github.com/shougayaki-1/care-record/pull/513)、[#292](https://github.com/shougayaki-1/care-record/issues/292) / [#505](https://github.com/shougayaki-1/care-record/pull/505)、[#304](https://github.com/shougayaki-1/care-record/issues/304) / [#496](https://github.com/shougayaki-1/care-record/pull/496) の変更を実稼働扱いしない。
- [#446](https://github.com/shougayaki-1/care-record/issues/446) は保存済み訂正案の再試行、[#315](https://github.com/shougayaki-1/care-record/issues/315) は通知稼働の条件。横断復帰は別受入。
- [#531](https://github.com/shougayaki-1/care-record/pull/531) の F-01/F-02/F-03/F-04/F-08/F-09/F-10/F-11/F-14/F-15/F-18 は前提にし、新たに同じ問題を複数起票しない。
