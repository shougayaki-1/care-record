# 非所属 super-admin の情報境界（#154）

対象は顧客業務権限を持たない platform super-admin。事業所に所属する owner は管理画面の super-admin ではなく、同じ合成記録に対する業務操作の許可対照に使う。

| 経路 | 権限・期待結果 | 検証先 |
| --- | --- | --- |
| `/super-admin` | 自分のプロフィールのロールを確認。表示は事業所名、登録日、当該事業所を最後に選択したプロフィール件数・利用者数。画面の表示制御だけを認可の根拠にしない。 | `src/app/super-admin/{layout,page}.tsx`（コード確認） |
| `getAllOrganizations` / `deleteOrganization` | Action側もセッションと `assertSuperAdmin` を確認。組織ID・名前・作成日・集計だけを許可し、削除は正規super-adminにも拒否。 | `src/app/actions/super-admin.test.ts`（モック） |
| 記録の画像表示 Action | `getReportImages` は記録の閲覧権限を先に確認し、呼出元のセッションで画像を署名する。Actionには署名の失敗や非表示の回帰もある。 | `src/app/actions/reports.images.test.ts`（モック、#256） |
| SQL / REST | ownerだけが対応する利用者・記録・記録本文・画像メタデータを読める。非所属super-adminには同じ合成行が返らない。 | `supabase/tests/super_admin_boundary.test.sql`（DB）、`scripts/db/test-super-admin-boundary.mjs`（REST） |
| 記録の下書き読取RPC | owner側で保存した合成下書きはownerに返り、非所属super-adminには返らない。 | 同APIスクリプト（実認証RPC）。書込拒否の代表例は既存pgTAP。 |
| 非公開Storageの記録画像 | ownerは署名URLを発行し、元のWebPとバイト一致する画像を取得できる。非所属super-adminには新規署名URLを発行しない。 | 同APIスクリプト。署名可能なパスの条件は既存 `report_image_storage_read.test.sql` も確認。 |

`serviceRoleForPlatformMetadata` の台帳登録先は `src/app/actions/super-admin.ts` のみ。目的別の関数名だけでDB権限を狭める仕組みではないため、消費箇所の境界は `npm run security:service-role` とActionのテーブル・列・返却項目の検査を併用する。

## 集計の意味（#750）

profiles.last_organization_id の関連件数を表示する。名簿3名、最後にこの事業所を選択したプロフィール2件なら2件。所属人数はこの情報から分からない。旧返却キー staffCount は互換維持のため残し、集計値が欠けたときは不明とする。職員名簿や有効な所属アカウント数が必要かは管理責任者の判断事項とし、詳細・取得項目や認可は増やさない。

## 非本番での再実行

1. Supabase CLI 2.108.0で、`/tmp` に **新規の使い捨て作業ディレクトリ**を作る。リポジトリから `supabase/config.toml`、`migrations`、`templates` をコピーする。`.temp`、本番/共有環境の認証情報、実データはコピーしない。
2. 作業ディレクトリ側の `project_id` をユニークな `care-record-154-<英小文字/数字6〜20文字>` に設定し、seedを無効にする。競合しないポートと、すべての公開ポートを `127.0.0.1` に制限したローカルDockerネットワークを用意し、Auth・REST・Storageを起動する。テストには作成したスタックに対応するローカルDockerソケットを使う。
3. リポジトリから `node scripts/db/test-super-admin-boundary.mjs <使い捨て作業ディレクトリ>` を実行する。スクリプトはリンク済みプロジェクト、ループバック外、ユーザーや事業所やStorageオブジェクトが既にあるDBを拒否する。合成アカウント・記録・画像はスクリプトで作るため、再実行は別の空スタックで行う。
4. pgTAPは別途、上記のローカル作業ディレクトリを指定して `super_admin_boundary.test.sql` と `report_image_storage_read.test.sql` を実行する。作業終了時は対象の使い捨てスタックのみ停止する。

このAPI検証は正規ログインのownerと、組織に未所属で一般の認証セッションを持つsuper-adminを使う。実データ、本番・Staging、ブラウザ実画面、機械アップロード経路、アプリの監査イベントは対象外。署名発行・バイト確認にはアプリと同じ300秒の指定を用いるが、その満了は待っていない。期限の確認は4秒の別URLだけで、発行済みURLの有効期間と、新規発行拒否は別の結果である。
