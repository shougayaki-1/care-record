# 管理メニューの表示設計レビュー #740

対象は 06f93bbd の表示のみ。[決定書](system-decisions.md) はバックアップ状況の閲覧と復元を分離し、[権限表](../src/components/roles/RolePermissionsMatrix.tsx) もログ閲覧とは独立に設定する。
[レイアウト](../src/components/layout/AppLayout.tsx) の経路表と[ログ](../src/app/app/logs/page.tsx)・[バックアップ](../src/app/app/backup/page.tsx)のページ判定は一致する。メニューの2行はどちらも canViewAuditLogs を使っている。以下は設計上の期待値で、UI実測ではない。

| auditLogs | backupStatus | 現行の入口 | PC・モバイルの期待 |
|---|---|---|---|
| 無 | 無 | なし | なし |
| 有 | 無 | 両方 | ログ |
| 無 | 有 | なし | バックアップ閲覧 |
| 有 | 有 | 両方 | 両方 |

表示変更を行う場合は currentOrg.effectivePermissions から毎回 checkManagementPermission で backupStatus を評価し、バックアップ行だけに使う。isAdmin は管理権限全体の論理和なので、他の管理項目がある場合も考慮し、管理見出しは実際に表示する子項目の論理和に合わせる。別の帳票群を巻き込まない。組織切替と権限再読では読み込み中、再読後、選択中のリンクが消える場合の強調とフォーカスを両幅で確認する。経路・ページ・Action・RLS、復元権限は変更対象外。
