# #757 本人シフトと提供記録の月境界

基点 06f93bbd。2026-12-29、合成データのみ。製品・DB・保存時刻は変更していない。
本人シフト画面の取得引数と表示、記録作成フォームの初期値、履歴の既存JST回帰を別々に確認した。
取得は myShifts.ts と同じ start_at < 終端 かつ end_at > 始端で模擬した。DB実測、保存後の請求上の帰属は対象外。

```sh
for zone in Asia/Tokyo UTC America/Los_Angeles; do
  TZ=$zone SHIFT_MONTH_PROBE=1 STORYBOOK_DISABLE_TELEMETRY=1 npm run test:unit -- --silent=false --reporter=verbose \
    src/app/app/shifts/my/page.test.tsx src/hooks/useRecordForm.test.tsx src/app/app/history/jstCalendar.test.tsx \
    -t 'measures the personal shift month|uses the JST month window'
done
```

JSTの1月1日00:15と15日12:00で初月を確認し、各々12月→1月→2月を選択。下表の4境界はUTC、隣同士が各月の半開区間。いずれの固定時刻でも同じ取得範囲と行だった。

|端末|初月（1日／15日）|12月、1月、2月、3月の開始（UTC）|early 表示と新規記録の初期日時|
|---|---|---|---|
|東京|1月／1月|11/30、12/31、1/31、2/28 各15:00|2027-01-01 00:10〜01:10|
|UTC|12月／1月|12/1、1/1、2/1、3/1 各00:00|2026-12-31 15:10〜16:10|
|ロサンゼルス|12月／1月|12/1、1/1、2/1、3/1 各08:00|2026-12-31 07:10〜08:10|

|合成予定（JST）|JST期待・東京実測|UTC・ロサンゼルス実測|
|---|---|---|
|ends 12/31 23:00〜翌0時|12月のみ|12月のみ|
|overlap 12/31 23:30〜翌00:30|12月と1月|12月のみ|
|early 1/1 00:10〜01:10|1月のみ|12月のみ|
|next 2/1 00:00〜01:00|2月のみ|1月のみ|

各月内に重複なし。東京の跨ぎの両月表示は意図どおり。JST基準では他2端末の1月に2件不足、1件余分。履歴は全端末で 2026-12-31T15:00Z 以上 2027-01-31T15:00Z 未満。

[勤怠V2 #281](https://github.com/shougayaki-1/care-record/issues/281) ⑦の勤務区間・暦日分割はJST。既存V1の記録は useRecordForm.formatDatetimeLocal と recordMonthPart.nextMonth がともに端末暦を使う。V1の本人予定・記録へ⑦を一律適用する決定は確認できず、採否を保留する。
JST統一なら取得、一覧、カレンダー、記録初期値、月分割、保存時の日時解釈を一緒に照合する必要がある。端末暦を維持するなら履歴と日付が異なる場合を明示する。取得だけ変えると一覧と記録のずれが残る。
