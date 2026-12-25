# #288/#293：通常制計算のための承認済み実働日正本

#281 §11（Q33–42）の通常制に段階的に接続する内部読取。00380は新規private関数のみで、既存の月確定#221・訂正#250・本人#240/#290、V1提供記録・RLS・公開RPCや役割・給与採用に変更しない。勤怠V2は既定OFF。提供記録・予定・本人の未承認提出は実働全体を証明しない（#290は参考照合）。

- `private.read_attendance_v2_approved_actual_day(org, employer, office, worker, assignment, employment, workDate, modeVersion)`。真正なブラウザーセッションと選択作業先・現行Auth/所属、#509同一人物・雇用/配属、有効期間、mode、#211正本を同一トランザクションの使用者ロック下で再照合し、資料が同じ状態で二度読めたときだけ返す。直接実行はanon/authenticated/service/MCP全て不可。これは認可の発行元ではない。⑤の専用 `attendance-ordinary-calculation-read` の別人現行#510権限・発行証跡・対象/適用期間/binding/resultを消費側で前後独立検証したprivate実行だけが使用する。権限不足・異なるscopeの合成や整形済み値を権限の代用にしない。
- 使用者全体の確認：#200 `identity_staff`は使用者・人物で一意。現行正本から指定日に関連する全組織の生きた配属・契約を照合。競合配属、複数契約、別事業所の正本併存、複数office-setting binding、実働/nonworkの他scope/モードとの衝突ではHOLD（外の詳細は出さない）。成功した日には `employerCoverage:'verified-single-office'`、ここで未確認の他雇用主の勤務は含めない。
- 成功は `status:'confirmed', workDate, sourceKind, sourceRevision, approvalRevision, assignmentVersion, employmentVersion, duties, explicitNonwork, workedSeconds, employerCoverage, sourcePin`。manual の `duties[0]` は実際の #214 receipt_idを`dutyId`、正本#250のsourceRevision:approvalRevisionを`dutyVersion`、承認済み配列の実際の順番と版をreferenceにする。既存の正本区間の絶対epoch秒・明示work/restをそのまま使用し `confirmed-attendance` / `confirmed-break` を返す。新しい勤務IDも工数も生成しない。`workedSeconds`はnative承認済み値。区間の順/範囲/連続/正本合計の既存検証を再利用。訂正中、差戻し、欠落、競合または終了/開始がJST日境界に触れ連続勤務の証明が不足する場合は保留。跨日勤務を推測して日別勤務に分割しない。
- #220の明示nonworkだけが `sourceKind:'confirmed-nonwork',workedSeconds:0,explicitNonwork:true,duties:[]`。#220は一つの真正な数値確認版と別の案件UUIDを持つため、`sourceRevision=approvalRevision` は同じ確認版の明示alias（別数値版を捏造しない）。実案件・証跡指紋をsourcePinに含める。`sourcePin`はscope/current producer pins・送出結果全体から計算した既存SHA-256契約で、認可・法令適合・計算確定とは異なる。
- `null`（無効/未認可/読み直し不一致）か`{status:'held',reason}`のみの未確定を返す。不明が0になる経路なし。`visit-evidence-only` は提供記録の真正な 正本選択に接続した参考記録であって、完全な実働を成立させない。別の完全性・区間分類・人間承認工程が必要。月/週の完全範囲、Q37の別権限による当日の明示外部勤務申告（同一人物/使用者/配属従属・重複HOLD）、Q33–36の暦・規程、有効日、Q38–42の法定判定/単価は⑤と各正本側の別責務。法令適合・正式給与出力をここで認定しない。

## 受入

1. Native cold/upgrade・strict lint・TAP ACL/不明否定・既存証跡保全。別用途/他tenant・同日源競合・有効期間外・日境界touch・未申告/訂正中をHOLDし、rawデータや推測0を返さない。
2. 既存隔離Aで真正承認済み通常勤務（June 30の訂正7h・休憩）と別の明示nonworkを、⑤の独立正規権限で実際の画面から読戻し、同じ承認/訂正識別子と秒を照合。正本サイン済み勤務と明示非勤務が別、旧証跡不変。専門roleが変更されたときは同じ条件でHOLD。#290真正訪問（重複/未分類）は別の参考表示; 正式actualはHOLDのまま。
3. ①正規binding/専用権限・⑤の業務用server→SQL権限付き消費側・公式型・実受入後に統合CI・独立レビュー。native SQLだけで法令判断、給与、外部勤務通算または全Issue受入を完了扱いしない。
