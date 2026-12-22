# 全ルートの棚卸し

Gitの固定SHA上で `src/app/**/page` と `route` を列挙。現行は39ページと利用者が見るHTML回復ハンドラ1本、補助HTTP13本。先行#531は画面サーフェス単位の39ルートとの分類差があり、ここではGitの実ルートファイルを物理単位で数えた。補助HTTPの取得や定期処理を画面の業務に混ぜない。query変種は一画面の別運用モード。全ルートに対応する入口・出辺の未確認はJSONで明示。

| ID | 場所 | 範囲・種別 | 先行ID | 入口判定 | 根拠 |
| --- | --- | --- | --- | --- | --- |
| WR-AUTH | / | main/page | S-AUTH | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/page.tsx) |
| WR-FORGOT | /auth/forgot-password | main/page | S-FORGOT | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/auth/forgot-password/page.tsx) |
| WR-RESET | /auth/reset-password | main/page | S-RESET | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/auth/reset-password/page.tsx) |
| WR-JOIN | /join | main/page | S-JOIN | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/join/page.tsx) |
| WR-SETUP | /setup | main/page | S-SETUP | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/setup/page.tsx) |
| WR-CONSENT | /oauth/consent | main/page | S-CONSENT | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/oauth/consent/page.tsx) |
| WR-RECOVERY | /api/auth/recover | main/html-handler | S-RECOVERY | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/api/auth/recover/route.ts) |
| WR-APP | /app | main/page | S-APP | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/page.tsx) |
| WR-SHELL | app-shell | main/embedded | S-SHELL | main | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/layout/AppLayout.tsx) |
| WR-REC | /app/record | main/page | S-REC | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/record/(entry)/page.tsx) |
| WR-REC-FORM | /app/record/[clientId] | main/page | S-REC-FORM | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/record/[clientId]/page.tsx) |
| WR-HISTORY | /app/history | main/page | S-HISTORY | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/history/page.tsx) |
| WR-INTERNAL | /app/internal-work | main/page | S-INTERNAL | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/internal-work/page.tsx) |
| WR-IMPORT | /app/ai-import | main/page | S-IMPORT | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/ai-import/page.tsx) |
| WR-AI | /app/ai-candidates | main/page | S-AI | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/ai-candidates/page.tsx) |
| WR-CORRECT-LIST | /app/mcp-record-corrections | main/page | S-CORRECT-LIST | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/mcp-record-corrections/page.tsx) |
| WR-CORRECT | /app/mcp-record-edit/[id] | main/page | S-CORRECT | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/mcp-record-edit/[id]/page.tsx) |
| WR-TRANSITION | /app/mcp-record-transition/[id] | main/page | S-TRANSITION | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/mcp-record-transition/[id]/page.tsx) |
| WR-TRANSITION-BATCH | /app/mcp-record-transition-batch/[id] | main/page | S-TRANSITION-BATCH | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/mcp-record-transition-batch/[id]/page.tsx) |
| WR-CLIENTS | /app/clients | main/page | S-CLIENTS | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/clients/page.tsx) |
| WR-CLIENT | /app/clients/[id] | main/page | S-CLIENT | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/clients/[id]/page.tsx) |
| WR-STAFF | /app/staff | main/page | S-STAFF | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/staff/page.tsx) |
| WR-MY-SHIFTS | /app/shifts/my | main/page | S-MY-SHIFTS | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/shifts/my/page.tsx) |
| WR-SHIFTS | /app/shifts/manage | main/page | S-SHIFTS | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/shifts/manage/page.tsx) |
| WR-SHIFT-CREATE | /app/mcp-shift-confirmation/[id] | main/page | S-SHIFT-CREATE | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/mcp-shift-confirmation/[id]/page.tsx) |
| WR-SHIFT-UPDATE | /app/mcp-shift-update/[id] | main/page | S-SHIFT-UPDATE | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/mcp-shift-update/[id]/page.tsx) |
| WR-SHIFT-BATCH | /app/mcp-shift-update-batch/[id] | main/page | S-SHIFT-BATCH | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/mcp-shift-update-batch/[id]/page.tsx) |
| WR-SHIFT-CANCEL | /app/mcp-shift-cancel/[id] | main/page | S-SHIFT-CANCEL | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/mcp-shift-cancel/[id]/page.tsx) |
| WR-REPORTS | /app/reports | main/page | S-REPORTS | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/reports/page.tsx) |
| WR-EXPORT | /app/reports?view=export | main/embedded | S-EXPORT | main | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/reports/ReportsClientPage.tsx) |
| WR-DELETE-REQUEST | /app/reports/deletion-requests | main/page | S-DELETE-REQUEST | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/reports/deletion-requests/page.tsx) |
| WR-STATS | /app/statistics | main/page | S-STATS | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/statistics/page.tsx) |
| WR-ACCOUNTS | /app/accounts | main/page | S-ACCOUNTS | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/accounts/page.tsx) |
| WR-ROLES | /app/settings/roles | main/page | S-ROLES | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/settings/roles/page.tsx) |
| WR-SETTINGS | /app/settings | main/page | S-SETTINGS | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/settings/page.tsx) |
| WR-MASTER | /app/mcp-master-edit/[id] | main/page | S-MASTER | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/mcp-master-edit/[id]/page.tsx) |
| WR-LOGS | /app/logs | main/page | S-LOGS | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/logs/page.tsx) |
| WR-BACKUP | /app/backup | main/page | S-BACKUP | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/backup/page.tsx) |
| WR-PROFILE | /app/profile | main/page | S-PROFILE | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/profile/page.tsx) |
| WR-CONNECTIONS | /app/ai-connections | main/page | S-CONNECTIONS | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/ai-connections/page.tsx) |
| WR-MANUAL | /manual | main/page | S-MANUAL | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/manual/page.tsx) |
| WR-SUPER | /super-admin | main/page | S-SUPER | repository-ui | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/super-admin/page.tsx) |
| WR-ERROR | app-error-boundary | main/embedded | S-ERROR | main | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/error.tsx) |
| WR-OFFLINE | app-offline-recovery | main/embedded | S-OFFLINE | main | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/ServiceWorkerCleanup.tsx) |
| WR-LOADING | app-loading-boundaries | main/embedded | S-LOADING | main | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/loading.tsx) |
| WR-NOTICES | app-notifications-popover | main/embedded | S-NOTICES | main | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/ui/NotificationsPopover.tsx) |
| WR-V2-COMPARE | storybook:attendance-weekboundarycomparison | main/embedded | S-V2-COMPARE | main | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/features/attendance-v2/comparison/AttendanceBoundaryComparison.tsx) |
| WR-D-SELF | /app/attendance-v2/me | draft/draft-route | D-SELF | draft | [実装](https://github.com/shougayaki-1/care-record/pull/504/files) |
| WR-D-FRESH | /app/attendance-v2/me/freshness | draft/draft-route | D-FRESH | draft | [実装](https://github.com/shougayaki-1/care-record/pull/524/files) |
| WR-D-SCHEDULE | /app/attendance-v2/current-schedule | draft/draft-route | D-SCHEDULE | draft | [実装](https://github.com/shougayaki-1/care-record/pull/517/files) |
| WR-D-SETTINGS | /app/attendance-v2/settings | draft/draft-route | D-SETTINGS | draft | [実装](https://github.com/shougayaki-1/care-record/pull/507/files) |
| WR-D-CORRECTION | /app/attendance-v2/correction/[reviewKey] | draft/draft-route | D-CORRECTION | draft | [実装](https://github.com/shougayaki-1/care-record/pull/513/files) |
| WR-D-REVIEW | /app/attendance-v2/review/[reviewKey] | draft/draft-route | D-REVIEW | draft | [実装](https://github.com/shougayaki-1/care-record/pull/513/files) |
| WR-D-PAYROLL | /app/attendance-v2/payroll/preview | draft/draft-route | D-PAYROLL | draft | [実装](https://github.com/shougayaki-1/care-record/pull/496/files) |
| WR-G-CLOSE | gallery:attendance-v2-closing-preflight | gallery/fixture | G-CLOSE | gallery | [実装](https://github.com/shougayaki-1/care-record/pull/505/files) |
| WR-G-PUNCH | gallery:attendance-v2-device-punch-simulation | gallery/fixture | G-PUNCH | gallery | 合成／境界 |
| WR-G-LEAVE | gallery:attendance-v2-leave-balance-simulation | gallery/fixture | G-LEAVE | gallery | 合成／境界 |
| WR-G-PAYROLL | gallery:attendance-v2-fixed-payroll-trial | gallery/fixture | G-PAYROLL | gallery | 合成／境界 |
| WR-BROWSER | browser-history | boundary/virtual | — | not-a-page | 合成／境界 |
| WR-EXACT-NOTICE-TARGET | notification-resolver | boundary/virtual | — | not-a-page | 合成／境界 |
| WR-EXTERNAL-AUTH | external-auth | boundary/virtual | — | not-a-page | 合成／境界 |
| WR-SERVICE-CALLER | service-caller | boundary/virtual | — | not-a-page | 合成／境界 |
| WR-HTTP-API-AI-EXTRACT | /api/ai/extract | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/api/ai/extract/route.ts) |
| WR-HTTP-API-AUTH-RECOVERY-ERROR | /api/auth/recovery-error | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/api/auth/recovery-error/route.ts) |
| WR-HTTP-API-CRON-ARCHIVE-AUDIT-V2 | /api/cron/archive-audit-v2 | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/api/cron/archive-audit-v2/route.ts) |
| WR-HTTP-API-CRON-ARCHIVE-AUDIT | /api/cron/archive-audit | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/api/cron/archive-audit/route.ts) |
| WR-HTTP-API-CRON-BACKUP-DAILY | /api/cron/backup-daily | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/api/cron/backup-daily/route.ts) |
| WR-HTTP-API-CRON-BACKUP-MONTHLY | /api/cron/backup-monthly | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/api/cron/backup-monthly/route.ts) |
| WR-HTTP-API-CRON-PURGE | /api/cron/purge | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/api/cron/purge/route.ts) |
| WR-HTTP-API-CRON-VERIFY-AUDIT | /api/cron/verify-audit | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/api/cron/verify-audit/route.ts) |
| WR-HTTP-API-GOOGLE-CALLBACK | /api/google/callback | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/api/google/callback/route.ts) |
| WR-HTTP-API-HEALTH | /api/health | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/api/health/route.ts) |
| WR-HTTP-AUTH-CALLBACK | /auth/callback | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/auth/callback/route.ts) |
| WR-HTTP-AUTH-REAUTH-CALLBACK | /auth/reauth-callback | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/auth/reauth-callback/route.ts) |
| WR-HTTP-AUTH-RECOVERY-CALLBACK | /auth/recovery-callback | main/http-handler | — | source-only support; no ordinary UI visit | [実装](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/auth/recovery-callback/route.ts) |


Draftは見た時点のheadと#531の描画headを別記する。特に給与試算 #496 はheadが変化しているため、先行ギャラリーを現在のDraftの実動作とは扱わない。Mainに含まれる勤怠V2の下位コードと有効な業務画面は別。
