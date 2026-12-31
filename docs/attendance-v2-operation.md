# 勤怠V2の利用開始・停止・再開

[親仕様の第13節](https://github.com/shougayaki-1/care-record/issues/281)に従う。配備直後はOFFのまま維持する。旧給与移行や全履歴の再計算は行わない。

## 利用開始と日常の操作

1. 本人が対象の事業所、開始日（日本日付）、給与期間・計算結果を確認し、利用開始を明示承認する。既存の[初期設定](attendance-v2-setup-only-mode.md)を完了したOFFの対象に限る。
2. 運用担当が対象・日付・決裁原本を照合する。指定された独立承認者、反映担当者の順に「事業所設定 → 基本設定」または「アカウント設定」の「勤怠の利用設定」から対象の決裁を開く。組織・遷移・利用開始日・期限を確認し、各自のパスワードで確定する。独立承認だけでは切り替わらない。「現在の利用設定を確認」で反映後の状態と開始日を再読する。
3. 開始日を含む給与期間と必要な周辺期間だけを扱う。週や給与期間は開始日で分割しない。設定や専用権限がない業務は保留する。給与の公開、支払・請求・外部送信にはそれぞれの承認が別途必要。

## 停止と再開

- 通常停止では権限が有効な本人の過去の月締め履歴や退職者本人の公開済み履歴のみが閲覧できる。緊急停止では履歴の閲覧も含めて勤怠V2業務を停止する。正式運用から直接、または通常停止後に緊急停止できる。提供記録・内勤・勤務予定の保存は継続する。
- 再開は同じ設定画面で新しい決裁を反映する。元の開始日を維持する。現責任者、未処理の仕事、規則などの設定、確定版が照合後に変われば再開を保留する。失効した権限や古い処理は復活しない。専用権限と新世代の設定・給与根拠を確認し、必要な範囲だけを再認可する。確定済みの差分は訂正・再承認経路に戻す。
- 結果不明時は再送せず、設定の現在版と監査履歴を照合する。期限切れ・担当者失効・状態変更時は最新の根拠で決裁を取り直す。旧給与への切替、既発行の再送・再支給、履歴削除、適用済みマイグレーションの書換えは行わない。

## 運用管理者向け

通常の公開設定と独立した既存の決裁画面設定 `CARE_RECORD_ATTENDANCE_V2_FORMAL_MODE_CONTROL_ENABLED` を使う。管理画面を表示しても事業所は有効化されない。決裁の受入は保護された既存の `private.record_attendance_v2_formal_mode_decision` に限定する。ブラウザや汎用サービスロールで原本を発行できない。

- 決裁は最大15分有効。既存引数の末尾に `p_start date` を追加した14引数版を使用する。初回 `activate` のみ、当日以前の承認された開始日・初期設定完了ID・責任者版を指定する。日付の省略や将来日の先行有効化は不可。
- `stop`・`emergency`・`resume` は直前の反映済み決裁IDを `p_activation` に指定し、初期設定完了IDは空とする。開始日は引き継ぐ。再開時のみ、現在有効な責任者版を再指定する。承認当時の対象と現状態が一致しない場合に直接テーブルを更新しない。
- 障害時はまず対象機能を停止する。アプリの切戻しとDBの復旧を分け、通常のリリース手順で履歴事前照合とバックアップ確認を行う。未知の差分があれば止める。DBは隔離復元で状態・確定版・変更分を照合し、修正用の新しいマイグレーションで回復する。障害後に保存された業務原本を古いバックアップで上書きしない。

## 初回の給与期間と日常の確認

アカウント設定の「勤怠・給与」を開く。現在の事業所で本人に認められた業務だけが表示される。

1. 「給与契約と初回期間を確認」で、職員、期間、算定元、単価、項目、担当者を照合する。16日始まりの場合、11月16日から12月16日の前日までが1期になる。利用開始日が12月1日でも11月16日からの実績を使う。開始日より前に終了した給与期間は生成しない。
2. 通常どおり提供記録・内勤・勤務予定を保存する。勤怠の確認で、同一時間帯の重なりや申告時間の不一致だけを調べる。[訪問の照合と訂正](attendance-v2-visit-reconciliation.md)と[非勤務の一括確認](attendance-v2-stage-two-288.md)を利用する。未入力を非勤務に置き換えない。期限切れや担当交代で処理できない確認票は[現担当へ再起票](attendance-v2-review-reissue.md)する。
3. 本人は休暇の日付と種類・取得量を選んで申請する。承認・取消後は[休暇残数](attendance-v2-leave-balance.md)を読み直す。[勤務目標と上限の予測](attendance-v2-stage-two-300.md#第三段階の通常経路b02)には実績と未消化の予定を使う。注意表示を見たことに対する承認は不要。上限超過で予定を確定できないときは対象の勤務予定を見直す。実際に働いた時間はそのまま記録する。
4. 勤怠を締め、[同じ使用者の複数事業所勤務](attendance-v2-employer-closing.md)は通算の根拠と重複分の配賦を確認する。[給与明細の算定根拠](attendance-v2-payroll-statements.md)で最新の期間と金額を確認する。跨月の場合は両方の勤怠締めが必要。公開済みの明細は本人が給与期間の開始月で参照できる。訂正時は当時の確定版を残し、既発行なら差額を確認する。担当者は[統計と給与の計算差](attendance-v2-stage-three-contracts.md)も参照する。
5. 「再集計を待っています」「自動で再試行します」の間は、前回集計の表示日時を確認する。通常は再入力や手動実行は不要。根拠が不足している職員・期間だけを確認し、他の職員の処理は継続する。支払期限が近い場合は、担当者が既存の代替手続と処理済みの有無を確認し、支払遅延と重複を防ぐ。

## 定期処理の運用

通常のDB更新はスケジュールを登録しない。稼働の承認後、管理担当が対象環境とUTC設定、既存ジョブを照合してから、保護された接続で `supabase/manual-migrations/20261231043523_schedule_attendance_periods.sql` を適用する。公開設定と別に、正式運用中で有効な権限・契約がある対象だけを処理する。

- `attendance-period-delta` が5分ごとに最大8契約を処理する。毎日午前3時（日本時間）に照合日を切り替え、3時2分に `attendance-period-daily` が最大20契約を処理する。中断後は最後に処理した期間から続行する。失敗した契約は間隔を延ばし、最長60分後に再試行する。
- 下記の件数と最終確認時刻を監視する。初回の巡回後も未照合が残る、失敗が続く、または最終確認時刻が進まない場合はジョブの実行状態、権限・契約期限、対象別の保留理由を確認する。個人名や金額を監視ログへ転記しない。
- 稼働を止める場合、対象事業所は利用設定で停止する。全体の定期処理停止が別途承認された場合は上記2ジョブの所有者・実行先と定義を確認してから pg_cron で無効にする。復帰時は同じ2ジョブだけを有効にし、失敗・未照合件数の減少を確認する。未処理の履歴や支給明細を消さない。

```sql
select count(*) as active_contracts,
       count(*) filter (where q.checked_cycle is null or q.checked_cycle <
         ((now() at time zone 'Asia/Tokyo') - interval '3 hours')::date) as outstanding,
       count(*) filter (where q.outcome = 'failed') as failed,
       count(*) filter (where q.outcome = 'retry') as retry,
       count(*) filter (where q.outcome = 'held') as held,
       max(q.checked_at) as last_check
from private.attendance_v2_statement_terms t
join private.attendance_v2_payroll_source_offers s on s.offer_id = t.source_id
join private.attendance_v2_office_controls c
  on (c.organization_id,c.state_version,c.mode) = (t.organization_id,s.mode_version,'formal')
left join private.attendance_v2_period_scans q using (mandate_id)
where t.first_period_start <= (now() at time zone 'Asia/Tokyo')::date
  and t.recorded_at <= now() and t.valid_until > now()
  and not exists (select from private.attendance_v2_statement_terms n where n.supersedes = t.mandate_id);
```
