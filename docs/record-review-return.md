# 審査後の復帰経路（#772）

06f93bbd。外部通信なし。合成の管理権限、一覧の復帰情報なし、記録版2で記録画面から router 呼出しまでを確認。

| 起点 | 到達経路と観測 | 決定が必要な復帰案 |
| --- | --- | --- |
| 記録通知 | 通知の report 資源ありで詳細へ。draftKey が付く場合あり。リンクなしは既読処理だけ | 通知一覧を再表示し開いた行へ。対象消失時は次行、末尾なら件数へ |
| MCP 個別・一括 | 各提案の「対象記録を確認」から詳細へ。提案の操作は実行していない | 権限と提案状態を再確認して対象リンクへ。一括で行が消えたら次行か件数へ |
| 直リンク | reportId だけなら MCP からのリンクと同じ入力。draftKey の補完は起点判別に使えない | 起点の推定をせず、許可済み一覧の見出しへ |

実装は [通知テンプレート](../supabase/migrations/20261115030003_mcp_business_alert_templates.sql)、[通知の遷移](../src/components/layout/NotificationsController.tsx)、[個別](../src/app/app/mcp-record-transition/%5Bid%5D/page.tsx)、[一括](../src/app/app/mcp-record-transition-batch/%5Bid%5D/page.tsx)、[記録操作](../src/hooks/recordForm/useRecordActions.ts) を参照。通知の受信者が審査できるとは限らない。承認は承認待ち、承認取消（差戻し）は承認済みだけを対象にした。

合成ルーターでは draftKey 有無の2条件とも、承認・承認取消は各1回の成功応答後に /app/reports へ push、閉じるは書込0で同じ一覧へ replace。履歴へ一律に戻るという前提とは異なる。戻り先の選択行・フォーカス指定なし。遷移後DOMは未測定。閉じる場合のみ、確認できる直前の一覧があれば back もあり得る。

統計→帳票の既存復帰優先順を維持し、帳票権限を失った場合は /app/history へ。組織変更では旧画面への復帰を破棄し、再送せず新組織の一覧を使う案とする。通知・提案からの復帰は現状未定義。採用時は同じ利用者・組織・記録でのみ有効な一時的な起点情報を使い、URLに氏名・任意戻り先を加えない。組織変更後と対象消失時の実画面確認は保留。

再現は npm run test:unit -- recordBaselineBoundaries NotificationsController.test reportListRecordReturn statisticsRecordReturn useRecordForm.test.tsx --maxWorkers=1。製品・MCP実処理の変更なし。
