# ナビゲーションの構成

Next.js 16.5.3 App Router、React 19.2.3、MUI v7。既存状態はURL、React局所state、WorkspaceContext、限定されたブラウザストレージ。React Routerの任意の履歴stateや全体状態ライブラリを業務復帰に使う証跡はない。

| 層 | 探索結果 | 失敗・復帰の留意点 |
|---|---|---|
| App Router / Proxy | ファイルベース、条件付きリダイレクト。Link、push、replace。帳票のURL正規化はscroll:false。 | router.backは履歴を戻す。事業所、起点、元画面の承認状態は証明しない。 |
| 記録のdraftKey | buildRecordPathが先にdraftKeyを発行し、子のreplaceが親pushに競合する例を減らす。直接URL・一部MCPの生成方法は異なる。 | draftKeyは認可キーではない。ID・対象と事業所は既存Actionで再照合。 |
| Workspace | WorkspaceContextで所属・ステータス、切替はサーバーに設定後/appへの全体遷移。未所属・失効・取得失敗は別。 | 古いタブや他事業所の局所選択は引き継がない。 |
| 帳票 | useReportFiltersのquery優先、主体×事業所×viewごとの好みだけをローカル保存。ページと選択は局所state。 | 復帰の表示条件と、操作の対象・版は別。好みを認可とみなさない。 |
| 記録の自動保存 | 3秒の予約・privateサーバ下書き・actor/org/draftKey、別スコープ破棄。close/dirtyとbeforeunload。 | SPAの全経路に適用されるdirty guardは確認できない。ブラウザ保存の介護データは提案しない。 |
| 再認証・通知 | owner追加時はsessionStorageと主体/組織を比較。通知はアプリ内パスのみ、既読化→所属確認→push。 | 個別のresumeを他業務にそのまま広げない。業務の承認と既読状態は別。 |
| モーダル | ConfirmProvider/AppDialog、シフト・AI・バックアップ等は元の一覧を残す。 | 狭幅の明示入口とclose後focus、画面をまたいだ状態は別検証。 |

Next.jsの[useRouter](https://nextjs.org/docs/app/api-reference/functions/use-router)と[ナビゲーション](https://nextjs.org/docs/app/getting-started/linking-and-navigating)。router.refreshによる再読込とサーバーキャッシュ無効化や業務版の照合は別。現行は[同一事業所の再取得通知](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/utils/recordFeedUpdates.ts)も使うため、一律Refreshへ置換しない。

[WHATWG Web Storage](https://html.spec.whatwg.org/multipage/webstorage.html#the-sessionstorage-attribute)のタブ／origin分離だけで、復元・複製・ログアウトが安全と判断しない。現在のlogoutStateがすべての画面好みキーを削除するとは断定しない。新設時は破棄範囲を明文化する。[遷移データ](data/transitions.json)
