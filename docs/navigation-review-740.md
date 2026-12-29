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

## 9e893682 追従後の実装・検証

PCサイドバーとモバイルメニューでログは `auditLogs`、バックアップ閲覧は `backupStatus` に従う。事業所切替中はこの2項目を一時的に除き、管理項目が残る場合だけ見出しを出す。選択中のメニュー文字にはテーマの `primary.dark` を使い、モバイルのダイアログには「メニュー」という名前を付けた。経路・ページ・Action・RLS は変更していない。

- `AppLayout.notifications.test.tsx` で両幅相当のバックアップ単独条件が修正前に失敗。修正後は4条件、切替待ち、再読、現在地、Tab 移動を確認。
- 一時的な合成 Story で AppLayout の外部依存をモックし、Chromium の 360px・1280px で4条件ずつ検証。初回に検出したダイアログの名前とフォーカス時の文字コントラストを修正後、全8件が成功した。実アカウントや実画面への遷移、E2E は対象外。
