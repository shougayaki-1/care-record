# 共通アーキテクチャ提案

A+Bを小さく先行。App Router・WorkspaceContext・既存認可・帳票のURL処理・確認モーダルを再利用。新しい全体状態管理は不要。

1. **WorkflowContext / RouteDescriptor**：起点は有限の種類、期間・タブ・並び・ページ等の非機微な位置だけを扱う。表示位置の例: {workflow: report-review, view: list, period: 2026-10, page: 2}。行・自由記入・任意URL・権限のスナップショットを含めない。
2. **ContextualBackButton / Breadcrumbs**：今の作業を表示。結果の読み戻し後に起点を検証済みのURLに変換。直リンク・期限切れ・廃止された画面なら安全な既定。ブラウザBackは残すが業務復帰とは別。
3. **ListStateRestoration / FocusRestoration**：帳票のuseReportFilters/useRecordQueryを起点にする。検証済み表示条件を再適用してから最新一覧で対象行・次行を探す。消滅は見出しへ。行内容・旧版・確定選択を復元しない。
4. **CompletionActions / ReviewQueue**：既存Actionで権限、版、保存、監査。結果を読み戻して完了と次の未処理を別表示。結果不明を成功として再送しない。件数と操作は許可範囲のみ。
5. **NavigationGuard**：dirty、保存中、保存済、失敗、結果不明を分け、SPA内の明示離脱に確認。ログアウト・事業所切替で古いcontextを送信しない。自動送信は増やさない。
6. **DetailDrawer**：短い関連原本の読み取りだけ。長い編集は既存ページ、モバイルは全画面。Nextの[Intercepting Routes](https://nextjs.org/docs/app/api-reference/file-conventions/intercepting-routes)はソフト遷移、直アクセス・リロード、フォーカス、認可の同値を別PoCで確かめてから。

| 保存先 | 可 | 不可 |
|---|---|---|
| URL | 非機微の年月・タブ・並び・ページ | 氏名、個人の検索内容、任意return URL、保存値 |
| React subtree | 同じ作業の候補表示、focus、dirty | 別scopeのデータ、状態の再利用 |
| TTL付きタブ内補助 | 同一scopeで必要な非機微位置キー | 本人・事業所の認可証、介護記録、旧承認版 |
| 認可済みサーバー | 既存下書き、最新データ、必要な監査 | UIからの権限注入、他事業所のキャッシュ |

まず現行の提供記録の個別承認で「必須操作そのまま」「再取得＋再認可」「PC/モバイルのfocus/エラー」の3点を確認し、既存一覧に展開。連続審査や正式給与は別の受入条件を作る。[ロードマップ](implementation-roadmap.md)
