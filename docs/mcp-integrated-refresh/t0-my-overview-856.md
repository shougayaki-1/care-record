# #856 T0：本人の業務確認先と許可済み総額（限定実装）

着手基準：`d284ab568f6f0f12d6dbe0e8cecd5a618c0c1ddf`（#880 統合済み main）。#856 全体の完了ではない。現在の配備、実接続、個人データの状態は推測しない。

## 今回の変更

- `get_my_dashboard`：所属事業所の選択可否を既存 `list_mcp_workspaces` で確認する。所属のみでは本人職員ID、在籍、勤怠対象、本人公開明細の受領者、事業所の機能有効状態、外部提供許可を保証しない。
- 正規Web画面へ案内：自分のシフト、自分の記録履歴、自分の勤務・休暇、公開済み給与明細、照会許可。日付は画面表示用のみ。シフト・給与明細へは月の表示フィルター、勤務へは日付を渡す。履歴は任意の日付URLを新設しない。給与条件による締め期間との一致は主張しない。Webで事業所切替・既存認可を再確認する。
- 明示選択された `own_payroll_resource_id` がある場合だけ、既存 `get_attendance_review` と同じ `readAttendanceReview` → `read_mcp_attendance_review` を `own-payroll` に固定して呼ぶ。選択IDは既存「勤怠・給与データの照会許可」の本人資料IDから指定。自動検索・推測・列挙を行わない。既存の用途・資料・接続・本人・権限・期限・停止・公開の判定を変更しない。出力は控除前総額のみ。成功した0円と未取得・許可不可を区別。期間、手取額、支給済み、内訳を推測しない。
- `ui://carerecord/my-overview-v1.html`：予定等の表示は未取得を明示し、既存Web画面へ誘導する。ホストの `ui/open-link` を使用、非対応または失敗時に固定URLをコピー可能。Appsがない場合は同じstructured/text内容を使用。ダッシュボードから正式処理を実行しない。
- OAuth scope・DB・migration・Web製品画面・既存ツール契約は変更しない。外部接続、実データ、本番操作なし。

## 確認した既存読取と残り

| 目的 | 現行Web資産 | 既存MCPの限界・今回の扱い |
| --- | --- | --- |
| 自分のシフト | `src/app/actions/shifts/myShifts.ts`、`src/app/app/shifts/my/page.tsx` | `list_mcp_shifts` は事業所・スタッフ任意フィルタの認可済管理読取（`20261029000001_mcp_shift_read.sql`）。接続本人のstaff ID・在籍の一致を保証する専用MCP契約ではない。照会はWebへ。 |
| 自分の記録、未提出 | `src/app/actions/recordFeed.ts`、`src/app/app/history/page.tsx` | `list_mcp_records` はアクセス可能な記録を任意職員・対象者で絞る（`20261107000001_mcp_record_read_service_date.sql`）。所有/実勤務本人の履歴完全性と同義ではない。 `get_mcp_self_staff_names` は紙取り込み用の名前ヒントでID・本人の在籍・勤務対象とは別。 |
| 勤務実績、内勤、休暇 | `src/app/actions/attendanceWork.ts`、`attendanceClosures.ts`、`internalWork.ts`、`src/app/app/attendance-v2/me/MyAttendance.tsx` | Webセッション用の本人業務読取。MCP scopeに本人個別勤怠と月間実績の読取契約なし。 `aggregate` は限定集計、`leave-plan` は指定資料の案であり、本人月間実績に代用しない。 |
| 本人公開明細 | `src/app/actions/normalPayroll.ts` の `getMyPayrollStatements`、`src/app/app/attendance-v2/me/statements/MyStatements.tsx` | MCP用途 `own-payroll` は `grossYen` だけ（`supabase/functions/_shared/attendance-review.ts`、`20270101014445_normal_connector_consent.sql`）。給与明細一覧・詳細・期間・支給/手取・履歴のMCP開示契約ではない。 |

### 真のダッシュボードに進むための追加判断

#856 を閉じない。既存の提供条件を維持し、本人の現在の事業所・職員紐付・在籍/対象・明細受領者・OAuth接続世代・個別外部提供許可の同一条件をDB読取時にも確かめる必要がある。

必要なら、別途承認された狭い本人・期間読取契約（シフト、原本の必要最小限の状態、実績・休暇、本人に公開済みの明細一覧と明示選択詳細）を既存業務正本に接続する。DB/認可に変更が必要なら差分・根拠・影響を事前提示し、本人用途同意と既存権限の精度を維持する。任意staff IDや全職員一覧、同名職員、管理者給与結果を自分のデータとみなさない。既存の本人原本・休日・勤務計算・公開明細の認可テストと比較し、合成事業所だけで正規MCP入口から一致、非公開・別人・別事業所・本人連携不明の拒否を検証する。Web利用だけの職員経路も残す。

## 検証

- Deno check（キャッシュのみ）。
- Edge入口合成テスト：所属のみ、0円の明示許可あり、正の総額、資料を取得できない場合、DBエラー・通信エラー・余分な応答項目、非所属・所属不明、任意staff ID/用途/無効日入力拒否。既存RPC以外を呼ばない。構造化結果とテキスト一致。
- MCP tool/resource登録、既存tool契約（単独候補39、静的resource2件）。
- Chromium合成ホストの実resource：1280/390幅、画面外へのはみ出しなし、固定リンク、ホスト不対応/拒否、異なるorigin拒否、未取得と真の0円、teardownで表示消去。実ChatGPTホスト・実OAuth・本番・実機は未試験。本人業務全体の完遂を意味しない。

## 追加承認後の本人限定読取（候補）

`read_mcp_my_overview` は新しい狭い読取API。MCP inputは事業所ID・JST半開区間（最大31日）・用途だけ。任意スタッフ、氏名検索、他事業所、口座、金額、出力内容の任意指定を受けない。現行OAuth証跡・現在の所属・勤務先・本人の確定紐付をDB内で検証し、返却前にも確認する。

- schedule/records: 既存MCPの事業所別読取設定と業務認可を継続。氏名／原文／顧客情報の出力なし。Webのマイシフトの直接割当、提供記録の実勤務職員（作成者ではない）を使い、本人に限定したID・日時・状態だけ。勤務原本の詳細は従来Webへ。
- attendance: Webと同じ `attendance_present_day(..., false, true)` を限られた出力に射影。日別状態・予定／正常な確定入力に基づく実働／有給秒数・保留入力件数・休暇状態・更新済み入力の現在状態（正式なすべての訂正履歴の意味ではない）。保留・対象外・未読取の秒数を0としない。
- statements: 本人に公開された通常版の期日・版・公開日時・IDのみ。Webの `payroll_statement_delivery` と `payroll_statement_intact` を再利用し、退職後経路／旧明細／未公開／他者／金額／手取／支給状態を提供しない。旧個別資料の `own-payroll` 許可は変更しない。
- 既存の「勤怠・給与データの照会許可」で、現在の本人が接続IDとセッションを確認し、勤務状態と公開明細一覧を別々に明示選択する。未設定は停止、期限は最大7日（既存OAuthの期限を超えない）、Webから停止可能。所属・口座紐付・雇用版・事業所設定版・OAuth同意世代に固定し、失効や変更は再承認が必要。通常Webセッションにだけ許可の設定入口を公開し、MCPから許可を作成できない。DBと監査のみ、既存の原本／給与／業務設定を書き換えない。

現時点の候補は合成Adapter/既存画面のunit/TypeScript確認のみ完了。実Postgres新規migration・pgTAPは未実行（既存共有DBやStagingを代用しない）。CIの隔離DB確認後に、明示承認済みの合成Staging事業所・本人・専用接続に対して、必要最小限の許可だけを設定して実接続を確認する。実際の個人情報・給与情報を使った受入、本番への許可設定、正式に#856完了扱いにする操作は行っていない。
