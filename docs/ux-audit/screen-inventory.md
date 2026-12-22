# 画面の棚卸し

基準 main `ca51f59555e4051d513702203e5d08b783e66d9a`。**main内のページ39/39、補助面8、Draft新規ルート7、合成のみの面4**。同一路線の出力モード、復旧HTML、共通エラー・ローディングは補助面に分離しました。提供記録のフィルタ・申請状態は同一画面の状態として数え、パラメータの実値は載せません。

## 本体と補助

| 画面 | 経路または部品 | 対象ロール | 描画証跡 | 採点 |
| --- | --- | --- | --- | --- |
| [S-AUTH 認証入口](screens/S-AUTH.md) | `/` | 未認証 | 合成サンプル | 10/10 |
| [S-FORGOT パスワード再設定の依頼](screens/S-FORGOT.md) | `/auth/forgot-password` | 未認証 | 合成サンプル | 10/10 |
| [S-RESET 新しいパスワードの登録](screens/S-RESET.md) | `/auth/reset-password` | 未認証 | 合成サンプル | 10/10 |
| [S-JOIN 招待の受諾](screens/S-JOIN.md) | `/join` | 招待を受けた人 | ソースのみ | 6/10 |
| [S-SETUP 初回設定・事業所作成・参加](screens/S-SETUP.md) | `/setup` | ログイン済み・招待を受けた人 | ソースのみ | 6/10 |
| [S-CONSENT 外部AIアプリ接続の同意](screens/S-CONSENT.md) | `/oauth/consent` | ログイン済み | ソースのみ | 6/10 |
| [S-RECOVERY 認証・アプリ復旧の独立ページ](screens/S-RECOVERY.md) | `/api/auth/recover` | ログイン済み・未認証 | ソースのみ | 6/10 |
| [S-APP 事業所決定・アプリ入口](screens/S-APP.md) | `/app` | ログイン済み | ソースのみ | 6/10 |
| [S-SHELL 共通ヘッダー・ナビゲーション](screens/S-SHELL.md) | `app-shell` | ログイン済み | 合成サンプル | 10/10 |
| [S-REC 記録の入口・候補選択](screens/S-REC.md) | `/app/record` | 職員・確認・審査担当 | ソースのみ | 6/10 |
| [S-REC-FORM 提供記録の入力・修正・承認](screens/S-REC-FORM.md) | `/app/record/[clientId]` | 職員・確認・審査担当 | 合成サンプル | 10/10 |
| [S-HISTORY 自分の履歴](screens/S-HISTORY.md) | `/app/history` | 職員・確認・審査担当 | 合成サンプル | 10/10 |
| [S-INTERNAL 内勤記録と一覧](screens/S-INTERNAL.md) | `/app/internal-work` | 職員・確認・審査担当 | 合成サンプル | 10/10 |
| [S-IMPORT AI一括取込](screens/S-IMPORT.md) | `/app/ai-import` | 職員・確認・審査担当 | 合成サンプル | 10/10 |
| [S-AI AI送信・要確認](screens/S-AI.md) | `/app/ai-candidates` | 確認・審査担当 | 合成サンプル | 10/10 |
| [S-CORRECT-LIST 保存した訂正案](screens/S-CORRECT-LIST.md) | `/app/mcp-record-corrections` | 職員・確認・審査担当 | ソースのみ | 6/10 |
| [S-CORRECT MCP記録訂正の確認](screens/S-CORRECT.md) | `/app/mcp-record-edit/[id]` | 職員・確認・審査担当 | ソースのみ | 6/10 |
| [S-TRANSITION MCP単件承認・差戻しの確認](screens/S-TRANSITION.md) | `/app/mcp-record-transition/[id]` | 確認・審査担当 | ソースのみ | 6/10 |
| [S-TRANSITION-BATCH MCP一括承認・差戻しの確認](screens/S-TRANSITION-BATCH.md) | `/app/mcp-record-transition-batch/[id]` | 確認・審査担当 | ソースのみ | 6/10 |
| [S-CLIENTS 利用者管理](screens/S-CLIENTS.md) | `/app/clients` | 事業所管理担当 | ソースのみ | 6/10 |
| [S-CLIENT 利用者別の担当・設定](screens/S-CLIENT.md) | `/app/clients/[id]` | 事業所管理担当 | ソースのみ | 6/10 |
| [S-STAFF 職員名簿・役割](screens/S-STAFF.md) | `/app/staff` | 事業所管理担当 | ソースのみ | 6/10 |
| [S-MY-SHIFTS 自分のシフト](screens/S-MY-SHIFTS.md) | `/app/shifts/my` | 職員・確認・審査担当 | 合成サンプル | 10/10 |
| [S-SHIFTS シフト管理・パターン](screens/S-SHIFTS.md) | `/app/shifts/manage` | シフト管理担当 | 合成サンプル | 10/10 |
| [S-SHIFT-CREATE MCPシフト登録の確認](screens/S-SHIFT-CREATE.md) | `/app/mcp-shift-confirmation/[id]` | シフト管理担当 | ソースのみ | 6/10 |
| [S-SHIFT-UPDATE MCPシフト単件更新の確認](screens/S-SHIFT-UPDATE.md) | `/app/mcp-shift-update/[id]` | シフト管理担当 | ソースのみ | 6/10 |
| [S-SHIFT-BATCH MCPシフト一括変更の確認](screens/S-SHIFT-BATCH.md) | `/app/mcp-shift-update-batch/[id]` | シフト管理担当 | ソースのみ | 6/10 |
| [S-SHIFT-CANCEL MCPシフト取消・論理削除の確認](screens/S-SHIFT-CANCEL.md) | `/app/mcp-shift-cancel/[id]` | シフト管理担当 | ソースのみ | 6/10 |
| [S-REPORTS 提供記録一覧・帳票出力](screens/S-REPORTS.md) | `/app/reports` | 確認・審査担当・事業所管理担当 | 合成サンプル | 10/10 |
| [S-EXPORT 帳票・出力モード（同一路線）](screens/S-EXPORT.md) | `/app/reports?view=export` | 確認・審査担当・事業所管理担当 | ソースのみ | 6/10 |
| [S-DELETE-REQUEST 記録削除依頼の確認](screens/S-DELETE-REQUEST.md) | `/app/reports/deletion-requests` | 確認・審査担当・事業所管理担当 | ソースのみ | 6/10 |
| [S-STATS 統計・予実・割増の参考値](screens/S-STATS.md) | `/app/statistics` | 確認・審査担当・事業所管理担当 | 合成サンプル | 10/10 |
| [S-ACCOUNTS アカウント・権限管理](screens/S-ACCOUNTS.md) | `/app/accounts` | 事業所管理担当 | 合成サンプル | 10/10 |
| [S-ROLES 役割・権限管理](screens/S-ROLES.md) | `/app/settings/roles` | 所有者・事業所管理担当 | 合成サンプル | 10/10 |
| [S-SETTINGS 事業所設定・連携](screens/S-SETTINGS.md) | `/app/settings` | 所有者・事業所管理担当 | 合成サンプル | 10/10 |
| [S-MASTER MCPマスタ変更の確認](screens/S-MASTER.md) | `/app/mcp-master-edit/[id]` | 事業所管理担当 | ソースのみ | 6/10 |
| [S-LOGS ログ・監査の閲覧](screens/S-LOGS.md) | `/app/logs` | 事業所管理担当・監査閲覧担当 | ソースのみ | 6/10 |
| [S-BACKUP バックアップ閲覧と保全状態](screens/S-BACKUP.md) | `/app/backup` | 事業所管理担当・監査閲覧担当 | 合成サンプル | 10/10 |
| [S-PROFILE 個人アカウント設定](screens/S-PROFILE.md) | `/app/profile` | ログイン済み | 合成サンプル | 10/10 |
| [S-CONNECTIONS 本人のAIアプリ接続](screens/S-CONNECTIONS.md) | `/app/ai-connections` | ログイン済み | ソースのみ | 6/10 |
| [S-MANUAL 操作マニュアル](screens/S-MANUAL.md) | `/manual` | ログイン済み・未認証 | ソースのみ | 6/10 |
| [S-SUPER プラットフォーム管理](screens/S-SUPER.md) | `/super-admin` | プラットフォーム管理担当 | ソースのみ | 6/10 |
| [S-ERROR エラー境界と復旧](screens/S-ERROR.md) | `app-error-boundary` | 未認証・ログイン済み | 合成サンプル | 10/10 |
| [S-OFFLINE オフライン関連の復旧境界（専用ルートなし）](screens/S-OFFLINE.md) | `app-offline-recovery` | ログイン済み | 合成サンプル | 10/10 |
| [S-LOADING 共通ロード・待機状態](screens/S-LOADING.md) | `app-loading-boundaries` | 未認証・ログイン済み | 合成サンプル | 9/10 |
| [S-NOTICES 共通通知パネル](screens/S-NOTICES.md) | `app-notifications-popover` | ログイン済み | 合成サンプル | 10/10 |
| [S-V2-COMPARE 勤怠V2週境界比較（合成コンポーネント）](screens/S-V2-COMPARE.md) | `storybook:attendance-weekboundarycomparison` | 確認・審査担当 | 合成サンプル | 10/10 |

## Draft・合成展示（mainのルートには数えない）

| 画面 | 候補経路・合成面 | 出どころ | 描画証跡 |
| --- | --- | --- | --- |
| [D-SELF マイ勤怠・申請](screens/D-SELF.md) | `/app/attendance-v2/me` | [#504](https://github.com/shougayaki-1/care-record/pull/504) | Gallery（厳密なPR版未照合） |
| [D-FRESH 本人月の表示状態照合](screens/D-FRESH.md) | `/app/attendance-v2/me/freshness` | [#524](https://github.com/shougayaki-1/care-record/pull/524) | 差分のみ |
| [D-SCHEDULE 現時点の本人予定](screens/D-SCHEDULE.md) | `/app/attendance-v2/current-schedule` | [#517](https://github.com/shougayaki-1/care-record/pull/517) | Gallery（厳密なPR版未照合） |
| [D-SETTINGS 有効日付き設定の参照](screens/D-SETTINGS.md) | `/app/attendance-v2/settings` | [#507](https://github.com/shougayaki-1/care-record/pull/507) | Gallery（厳密なPR版未照合） |
| [D-CORRECTION 本人の訂正申請](screens/D-CORRECTION.md) | `/app/attendance-v2/correction/[reviewKey]` | [#513](https://github.com/shougayaki-1/care-record/pull/513) | Gallery（厳密なPR版未照合） |
| [D-REVIEW 訂正の審査](screens/D-REVIEW.md) | `/app/attendance-v2/review/[reviewKey]` | [#513](https://github.com/shougayaki-1/care-record/pull/513) | Gallery（厳密なPR版未照合） |
| [D-PAYROLL 給与試算ワークスペース](screens/D-PAYROLL.md) | `/app/attendance-v2/payroll/preview` | [#496](https://github.com/shougayaki-1/care-record/pull/496) | 差分のみ |
| [G-CLOSE 締め前確認（合成パネルのみ）](screens/G-CLOSE.md) | `gallery:attendance-v2-closing-preflight` | [#505](https://github.com/shougayaki-1/care-record/pull/505) | Gallery（厳密なPR版未照合） |
| [G-PUNCH 打刻・圏外同期（合成シミュレーション）](screens/G-PUNCH.md) | `gallery:attendance-v2-device-punch-simulation` | 合成のみ | Gallery（厳密なPR版未照合） |
| [G-LEAVE 休暇候補（架空台帳デモ）](screens/G-LEAVE.md) | `gallery:attendance-v2-leave-balance-simulation` | 合成のみ | Gallery（厳密なPR版未照合） |
| [G-PAYROLL 給与試算の固定例（合成）](screens/G-PAYROLL.md) | `gallery:attendance-v2-fixed-payroll-trial` | 合成のみ | Gallery（厳密なPR版未照合） |

### 開いているPRの影響

照会したOpen PR **26本**はすべて本体と分離。ファイル一覧の全件を照合し、次表にルートを持つ候補を掲載。全件と取得できたheadは [audit-metadata.json](data/audit-metadata.json) を参照。
#495/#500/#506/#515 は元Draftのままですが、#523で該当コードは基準mainに統合済み。#516の統計復旧は別の未マージ差分。#399/#402は実験で画面なし。UIの変更ファイルがないPRは画面数に含めません。

| PR | Draft head | 候補上のroute変更 |
| --- | --- | --- |
| [#524](https://github.com/shougayaki-1/care-record/pull/524) | `5750ec8d6420` | src/app/app/attendance-v2/me/freshness/page.tsx |
| [#517](https://github.com/shougayaki-1/care-record/pull/517) | `498a7801aa56` | src/app/app/attendance-v2/current-schedule/page.tsx |
| [#516](https://github.com/shougayaki-1/care-record/pull/516) | `a97f063e5630` | src/app/app/statistics/page.tsx |
| [#515](https://github.com/shougayaki-1/care-record/pull/515) | `ba4f571575d8` | src/app/app/record/[clientId]/page.tsx |
| [#513](https://github.com/shougayaki-1/care-record/pull/513) | `58a381bffd0a` | src/app/app/attendance-v2/correction/[reviewKey]/page.tsx, src/app/app/attendance-v2/review/[reviewKey]/page.tsx |
| [#507](https://github.com/shougayaki-1/care-record/pull/507) | `7c3648011e77` | src/app/app/attendance-v2/settings/page.tsx |
| [#504](https://github.com/shougayaki-1/care-record/pull/504) | `1cc7471d45df` | src/app/app/attendance-v2/me/page.tsx |
| [#500](https://github.com/shougayaki-1/care-record/pull/500) | `abf941b57b64` | src/app/app/statistics/page.tsx |
| [#496](https://github.com/shougayaki-1/care-record/pull/496) | `4f428bf4edc8` | src/app/app/attendance-v2/payroll/preview/page.tsx |
| [#495](https://github.com/shougayaki-1/care-record/pull/495) | `8fba31b94189` | src/app/app/statistics/page.tsx |

main上の勤怠関連は既存のシフト・統計・検証用コンポーネントです。正式な打刻、オフライン同期、年休、勤怠の締め操作、給与出力が稼働しているとは扱いません。旧サービスワーカーの片付けコードは、オフライン保存を保証しません。
