# 監査検証 worker の試作

Issue #152 / PR #245 の worker は未完成です。成功 receipt、週次 schedule、独立監視、snapshot の保持・回収は未実装です。起動すると監査データの snapshot が DB に複製されるため、保持・容量方針と切替基点を承認するまで実環境では起動しません。自動実行・IAM・secret の設定はこの変更に含みません。

worker は GitHub Actions の `google-github-actions/auth` による WIF 外部アカウント認証を前提とし、静的サービスアカウント鍵を拒否します。実際の IAM、bucket の保持設定、workflow と API の独立性は、この形式検証だけでは保証されません。環境ごとの権限と保持設定は別途確認が必要です。

将来の実行側は、`APP_ENV`、`AUDIT_ARCHIVE_MODE=v2`、監査 bucket・project と一致確認用 project、DB 外に固定した control の object 名・generation・SHA-256・サイズを既存アーカイブ設定と同じ変数で渡します。加えて固定 HTTPS origin (`AUDIT_VERIFIER_ORIGIN`)、`CRON_SECRET`、Discord webhook、WIF の `GOOGLE_APPLICATION_CREDENTIALS`、および実行ごとに安定した実開始時刻 `AUDIT_VERIFICATION_STARTED_AT` を渡します。v1 再計算設定がある場合は `AUDIT_RECOMPUTE_OBJECT`、`AUDIT_RECOMPUTE_GENERATION`、`AUDIT_RECOMPUTE_SHA256`、`AUDIT_RECOMPUTE_SIZE` をすべて固定します。

同じ GitHub Actions run・attempt の再送は同じ snapshot 要求 ID を使い、別 attempt は別 ID を使います。receipt の再送には同じ実開始時刻も必要です。`AUDIT_VERIFIER_ENABLED=true` がない場合、または認証・環境・固定参照が不正な場合は実行前に非成功で終了します。成功経路はまだなく、検証と通知を終えても現状は非成功です。通知不能や結果保存不能も非成功です。非成功receiptのGCS送信・読戻しにも残りの時間上限を適用します。送信済み要求が期限の前後で確定する可能性はあるため、期限切れを保存成功とは扱わず、その場の再照合は開始しません。同じrun・attemptの承認済み再送時には、既存のcreate-only照合に従います。worker 起動前の依存取得・時刻取得・WIF 認証の失敗時は、ガード通過後に依存不要の固定分類通知を試みます。checkout が失敗して通知用スクリプトを取得できない場合や runner 自体の停止は通知を保証できず、独立監視が必要です。応答喪失時の再送では通知が重複する場合があります。

入口は `npm run audit:verify` です。手動 workflow は staging を既定とし、main 以外または `AUDIT_VERIFIER_MANUAL_ENABLED` 未設定では認証前に失敗します。production には別途 `AUDIT_VERIFIER_PRODUCTION_APPROVED` が必要です。これらの設定値は今回変更していません。実行 attempt の開始時刻は GitHub API の該当 attempt から読み、receipt の再送時に固定します。環境ごとの同時実行は直列化し、既存実行を中断しません。

現時点では合成環境でのみ確認し、実環境への適用や schedule 有効化には別途計画と承認が必要です。

## schedule の独立監視試作

使い方だけを見るには `npm run audit:watch-schedule -- --help` を実行します。終了コード 0 はヘルプ表示だけを示し、監視や検証の成功ではありません。監視は引数なしでのみ起動します。未対応の引数（`--dry-run` など）を渡すと、監視を起動せずに終了コード 2 を返します。 監視処理の読込みや起動が予期せず失敗した場合は、詳細を表示せず `audit_schedule_unavailable` と終了コード 1 を返します。実行環境や依存関係の設定を確認してください。

`npm run audit:watch-schedule` は既定で無効です。将来、GitHub Actions と障害点を共有しない別の実行基盤から起動する想定で、control を固定 generation で読み、GitHub の scheduled run と環境名付き `Audit verification (<environment>)` ジョブ内の `Verify audit preservation` ステップ開始を確認します。手動実行や別環境、skip されたステップは数えません。再実行で対象ジョブが省かれる場合に備えて最大10 attempt を遡り、それより古い結果が必要なら未完了とします。8 日を超えて対象の開始がなければ固定分類で通知します。実際の schedule はまだ存在せず、監視先や定期起動も設定していません。
通知の配信を確認できなかった場合は、観測済みの状態と `audit_schedule_notification_failed` を記録し、非ゼロで終了します。応答が失われても通知は届いている可能性があるため、同じ実行で再送しません。観測前の障害には引き続き固定分類の通知を試みます。

監視に対応する成功 receipt の契約はまだなく、対象ステップが開始されても検証成功とは扱いません。運用者が DB 外に固定した週次監視開始時刻から 8 日超は、検証成功を裏付ける対応済み証拠がない状態として通知し、プロセスは常に非ゼロで終了します。これは最後の成功 receipt からの経過時間を測定する完成済み監視ではありません。成功 receipt の形式・履歴の扱いを決めた後に更新する必要があります。

実行には環境別 control・bucket・project の固定値に加え、アーカイブ開始時刻とは別の `AUDIT_VERIFICATION_MONITORING_STARTED_AT`、読み取り専用の `AUDIT_WATCHDOG_GITHUB_TOKEN`、固定 Actions run link `AUDIT_WATCHDOG_EVIDENCE_URL`、Discord webhook と `AUDIT_SCHEDULE_WATCH_ENABLED=true` が必要です。静的 GCP 鍵や `GOOGLE_APPLICATION_CREDENTIALS` は受け付けず、実行基盤の ambient identity を使います。保存先の読み取り以外の GCS 操作は呼ばず、実 IAM の読み取り限定と通知配送は別途確認が必要です。schedule・IAM・secret を変更したり、有効化したりしていません。

## 成功判定に向けた候補receiptの非稼働検証

`candidateReceipt.ts` は合成証拠を照合するための純粋関数です。worker・monitor・APIから呼ばれず、ファイル・外部保存先を読まず、候補も成功receiptも発行しません。合成で認める値は `evidence_only` だけで、既存 `verification/<environment>/runs/` には書き込めません。

- 実行環境・run/attemptと開始時刻、外部のcontrol/baseline/manifest、最新manifestのgeneration読戻し、候補bytesのpinを呼出側が**独立して**固定します。候補自体から期待値を転記しては証拠になりません。候補の世代・名前・サイズ・SHA-256と、受信した正規JSON bytesを照合します。組織・イベントの識別子、行内容は候補に含めません。
- 完全なページ走査と最新の完全アーカイブを両方要求し、全scope/head・v1件数と累積digest・v2件数とraw inventoryのdigestを照合します。v2の比較には既存のscope/sequence → raw-inventory digest mapを両側から独立に検証後、純粋な `candidateV2InventoryDigest` でscope順・同scope内の数値sequence順で双方をコミットします。関数は元の行やmapが真正であることまでは証明しません。
- 保守的に、未保全の新規v2、v1再計算の不足や異常、最終ページ欠如、予算超過は保留。v1は完全再計算を確認できても歴史的判定を `unresolved` のままにします。これは事業所の運用・許容範囲を決める仕様ではなく、成功receiptの形式、異常を含むv1の扱い、運用者の証跡レビュー、容量と保持/回収、独立監視の承認は別です。

## snapshot 保持・容量: オフライン試算（未記入・未承認）

`snapshotCapacity.ts` は、運用者が別に固定した3件のJSONとそのSHA-256だけを評価する純粋関数です。入力の収集や保持・回収は実装しておらず、worker/API/監視からの呼出しもありません。正規形式と固定参照を確認するだけで、承認者や測定の真正性は独立に確認する必要があります。

1. **承認済み計画**（`audit-snapshot-capacity-policy:1`）: 対象環境、適用期限、試算期間・手動の保持レビュー期限、証跡の許容経過時間、容量上限・予約容量、他の保全処理による増加見込み、許容lock待機、distinct attemptの総数と最大同時数を明示します。定例だけでなく追加attemptと、DBが確定してから中止した試行も総数に含めます。未定の数値は推測せず未承認にします。
2. **基準測定**（`audit-snapshot-capacity-baseline:1`）: 非公開証跡で `audit_archive_runs`・`audit_archive_items`・`audit_verification_requests` の索引とTOASTを含めた合計、保持中のsnapshot数、次回対象のhead＋行・scope・最大item UTF-8サイズ、採取時刻を確定します。共有のarchive書込を除外して小さく見積もらないでください。
3. **使い捨て環境の合成負荷測定**（`audit-snapshot-capacity-benchmark:1`）: 10万候補行以上、複数scope、検証中の追記、想定最大itemと同時distinct attemptを覆う全経路の測定が必要です。ページ内の件数とSQL/HTTPのbytes上限、SQL/API/全体の時間、lock待機、1件あたりの保持bytesと別枠の一時bytes上限を記録。処理時間は正のミリ秒値（1ms未満は切り上げ）で記録します。lock待機が発生しなければ0msとできます。既存のDB内だけの読み出し測定は代用しません。単体fixtureは計算の確認でありこの測定ではありません。

試算ピーク = 共有状態の基準bytes ＋ 全distinct attemptの保持増分 ＋ 最大同時attemptの一時増分 ＋ 他の保全処理の増加見込み。余裕を予約した後の容量と比較し、保持済み分の回収は常に **0 bytes** とします。同じrequestの再利用はdistinct attempt間の保持を減らさず、期限切れは物理削除の許可になりません。現行のページ/worker/SQL上限と、運用者が決める容量・lock・保持時期は区別します。 `dry_estimate_only` は乾式試算であり、DB・全体負荷の実証や実環境の許可は別です。

対象切替と結び付けた乾式試算には、上記3つのスキーマ名の末尾を `:2` にした証跡が必要です。各証跡は `scope` に対象環境、切替ID、検証コードの固定コミット、snapshot契約のSHA-256を持ちます。これらは運用者が候補とは独立に固定した対象と、3文書すべてで一致する必要があります。同じ環境の別切替、別コード・snapshot契約、対象を持たない `:1` は流用できません。digestの対象になるsnapshot契約の特定や承認は呼出元の責任で、関数が契約や証跡を取得することはありません。

`assessScopedSnapshotCapacity` は別に固定した対象のheadを含む行数・scope数・最大item・全attempt数・最大同時attempt数・対象期間が承認済み計画と基準に収まるかも確認します。対象の方が大きい場合は `target_coverage_incomplete` で保留します。元の合成測定・期限・保持・容量上限の条件を省略せず、通過しても結果は `dry_estimate_only` のままです。既存の `:1` 試算はそのまま残しますが、個別切替の裏付けには使えません。どちらもworker・API・監視には未接続です。

## 終了証跡の乾式分類（監視へ未接続）

`scheduleFinishEvidence.ts` の `inspectScheduledFinish` は既存のschedule観測（開始判定）とは別の純粋関数です。運用者が承認して別に固定した対象環境・切替ID・1回分の許容開始窓／終了期限と、独立して取得・固定した同じ窓の照会範囲・全件性・最新対象 attempt を照合します。workflowや監視を起動せず、receipt発行・GCS読出し・通知は行いません。証跡の作成者、取得方法、運用者による許可はこの関数の外で確認します。現在の workflow は手動のみです。

対象stepの終了だけなら `finish_unresolved`。当該環境・run・attempt・開始時刻に紐づく既存の非成功receiptを、別固定済みの参照・世代・サイズ・SHA-256・終了後の読戻し時刻で確認できた場合だけ `finish_non_success_recorded` と固定分類を返します。手動実行、開始だけ、承認窓外（過去runの再実行を含む）、旧世代、receiptなし、候補receipt、成功を名乗るreceiptは検証成功になりません。

計画・照会範囲（空の結果を含む）・対象attemptのすべてで、当該リポジトリの `.github/workflows/audit-verification-manual.yml`、`schedule`、`main`、`Audit verification (対象環境)`、`Verify audit preservation` が一致する必要があります。窓の終了後、開始から終了までを全件照会した証跡がある場合だけ、不在と古い証跡を区別します。取得側はrun一覧の全ページと、各runの1回目から報告された最新のattemptまでの全jobページ・stepを確認したことを別々に記録します。最新のattemptに対象stepがなかった場合に限り、全件確認の上で以前の対象attemptを選べます。照会範囲・試行履歴が不完全なら `unresolved`。終了救済の期限値や週次スケジュールは本コードに設定しません。既存の8日超監視の変更、成功の証跡契約、実IAM、照会・運用・通知の検証は別途承認が必要です。

`reconcileScheduledFinish` は独立に固定した窓・履歴と、検証結果だけを読む専用の読出し関数を受け取ります。照会範囲と独立の事前読戻し記録が揃った場合に限り、該当試行の固定名・固定世代をストリームで1回だけ開きます。読出しと分類に同じ5秒の単調時計による期限を使い、受信中は固定されたサイズ（最大16 KiB）を越える前に読出しを中止します。オブジェクトがなければ終了は未確定のままです。期限超過・中断、サイズ不一致では非成功記録の確認も返しません。この再読込は事前読戻し時刻・照会範囲の証明を新たに作るものではなく、候補や正式の成功記録の発行、一覧取得、認証設定、実行基盤への接続も行いません。失敗結果の記録と監査検証の成功は別のままです。

## 証跡をまとめて判定する前の未確定事項

現行の3検査の結果を足し合わせても、監査検証の成功にはなりません。容量試算は予定の負荷、候補receiptは未発行の整合性資料、終了証跡は特定の試行についての観測です。それぞれの役割を維持し、成功・有効化を返す共通判定は作りません。

| 突き合わせる証跡 | 統合前に確定する契約 | 拒否・保留の合成試験 |
| --- | --- | --- |
| 容量と検証対象 | 容量v2の乾式試算は、独立に固定した対象との環境・切替ID・検証版・snapshot契約・負荷の対応を確認する。実際の発行・統合前には、独立した証跡の取得方法と対象scopeの実測を運用者が確認する。 | 同じ環境の別cutover・別スキーマ、行数は同じでもscope／最大itemが範囲外、計画・測定の期限切れは保留。dry estimateや小規模fixtureを負荷実測として扱わない。 |
| 候補と独立した終了観測 | 同じ環境・切替ID・run・attempt・実開始時刻を照合する。対象workflow／job／stepの終了時刻と独立した保管先readback時刻を別々に確認し、候補の完了時刻をどの観測区間に含めるか、許容時差と証跡の有効期間を決める。保存成功の根拠にするなら、正式receiptの対象manifest参照・世代・SHA-256・サイズを独立に固定する契約が別途必要。 | 終了だけ、coverageのない空結果、別attempt、過去runの再実行、古い世代、候補しかない場合は保留。非成功receiptがある同じattemptに候補を足しても成功にはしない。 |
| 検証結果と運用の判断 | 全ページ・アーカイブ全量の一致と、歴史的v1の扱いは別に記録する。正式な成功の受入条件、実行・書込主体から独立した証跡取得、運用者が許可した開始窓／保持と容量の根拠は、設定や実行の前に確定する。 | 途中ページ、未保全の末尾、v1未再計算・異常・未解決を、job終了や容量余裕で補わない。正式な契約がない間は、すべての乾式検査が通っても運用許可を出さない。 |

将来の報告では、対象の有無・観測の完全性、非成功の記録、容量試算、保全検証の判定を別欄にします。全体を単一の「成功」で上書きせず、必要な証跡が欠けている場合はその理由を残します。

## #245 / #262 の統合ドラフト

この差分は、#245 の試作と、その上の #262（非成功記録の時間制限を含む）を最新 main に重ねて、保全して検証するためのものです。元の支線は保持し、#318 の切替・検証版に紐づく乾式容量チェックは別レビューに残します。アーカイブ既存経路の再開カーソル検証（#277）と通常の定期起動は維持します。

- 合成CIの通過は実際の保存・取得、復元、IAM、保持、容量、実運用の成功判定を保証しません。実行経路の成功receiptは未実装で、手動起動の許可、週次schedule、独立基盤への接続もありません。
- 既存DBの合成アップグレードで、未統合の5件（旧20261125/26）の版番号が既存版より古いことを確認しました。承認されたStaging・本番の履歴照合で旧5件の版・名称の記録が見当たらないことを確かめ、この統合支線だけで `20261219010001`〜`20261219010005` に付け直しました。SQLの内容・依存順・既に統合済みの履歴は変更せず、通常の移行CIを適用します。合成DBの結果は既存環境での適用を保証しません。実環境への適用・配備は行いません。
- #150・#151 の保全／復元と切替証跡、保持・回収・実測容量、成功の判定と独立した監視が揃うまでは、本文の試作を最新コードに統合できても、週次運用へ進めません。

## #152 週次有効化の受入条件

有効化判断は保留。次の条件を同一の Staging 切替について順に実証する。

1. #150・#151 の後、固定した最終 control / baseline の配下で writer が
   `complete` manifest と参照 chunk を実際に保存する。別主体が固定 generation・
   size・SHA-256 で読戻し、現在の manifest と連続系列、固定 v1 全量、v2 head を照合する。
   切替前 inventory や保存の HTTP 応答はこの条件の証跡に数えない。
2. 監査責任者が過去の v1 異常・再計算不能・未保全 v2 の扱いを承認し、容量と snapshot
   の保持・回収を確認する。手動 worker の正規成功契約を承認し、対象環境・切替ID・
   run/attempt・時刻、固定 control・baseline・完了 manifest の参照を成功 receipt に結び付ける。
   現行の `audit-verification-result:1` は非成功のみ。候補や non-success を正規成功として扱わない。
3. 承認された手動 1 回で verifier が正式な成功 receipt を create-only で保存する。
   発行主体とは独立した読み取り主体が、事前に固定した実行と archive 参照に照らし、
   receipt の generation・size・SHA-256 と current object を再照合する。競合・応答喪失・
   期限超過・古い generation・別 attempt・読戻し不可は成功にしない。この実行証跡と
   独立基盤からの終了監視・通知配送が受入済みになるまで、週次の起動設定を入れない。

ローカル回帰では `node --test scripts/audit/workflow.test.mjs` が手動の入口ガードと
未登録の cron を検査する。検証 worker の unit 試験は、同じ receipt キーに成功を名乗る
既存 object があっても採用・上書きしないことを確認する。これらは実保存・独立読戻し・
正式成功 receipt の受入証跡ではない。

### 正式成功 receipt の提案仕様

`successReceipt.ts` は検証済みの保全結果と独立したアーカイブ再生結果から、
`audit-verification-success:1` の期待 bytes を決める。格納候補は
`verification/<environment>/runs/<runId>/<attempt>.json`。内容は次の値に固定する。

- 環境、GitHub run / attempt、実開始・完了時刻、DB snapshot run、cutover ID。
- 最終 control・baseline・complete manifest の name、generation、size、SHA-256 と manifest ordinal。
- 固定 v1 の件数・digest・再計算件数、v2 全行の累積 digest、全 scope の固定 head commitment、
  ページ数と最終ページ受領。過去の v1 判定は `unresolved` を維持する。

検査アダプタは既存の snapshot・保全比較を実行し、別の読取り主体から最新 complete
manifest までの系列と全 chunk を再生する。control・baseline・complete manifest・
再計算設定の固定 pin と一致した現行 generation を receipt 読戻しの前後で確認する。
この個別照合は複数オブジェクトの原子的なスナップショットを保証しない。共通の全量照合を使い、未保全の tail、異常のある v1、再計算
不足、最終ページ未受領、古い generation、異なる attempt、候補・非成功 receipt を拒否する。
アダプタは検査結果として `success_contract_evidence_only` を返す。週次や配備からは呼ばれない。

正式発行前には、稼働用の発行主体、独立読取主体、固定 pin の承認経路を認証し、
同じ run/attempt で新規の create-only 保存が確定した証拠を残す必要がある。既存 object、
応答不明、合成検査の通過だけでは発行済み・成功と扱わない。現行 worker は正式成功を発行せず、
週次起動は引き続き無効。Staging の実アーカイブ・実 receipt と独立読戻しの受入を本番設定に先行させる。

#### 元の snapshot と発行主体の固定

成功契約の承認 context に、最初に作成した DB `snapshotRun`、固定 bucket、
発行主体・独立読戻し主体のサービスアカウントを記録する。読戻し側はこの UUID の
page/recompute だけを呼ぶ。期限切れ・未取得・別 UUID の場合は保留し、`begin` で
代替 snapshot を作らない。基準点の v1 inventory receipt までの系列と chunk、および
切替後の complete manifest 系列と chunk を独立して再生する。

発行側のコネクタには、当該 attempt の `ifGenerationMatch=0` に対する
GCS の確定した新規作成応答（200/201）、その応答に対応する bucket・発行主体・時刻・
name/generation/size/digest の証跡確認が必要。通常の create/reconcile 結果、412、
応答喪失、既存 object の readback は新規発行証跡にできない。独立コネクタは認証された
実効主体とその主体で開いた読み取り専用 Store をまとめて渡す。同じ主体、または
申告されたアカウント名だけでは独立性を満たさない。

合成試験は非空の v1 を含む固定 snapshot、再計算 RPC の応答契約、v1/v2 の欠落 chunk、
新規作成未確認、同一主体を検査する。再計算 bytes と provider 応答は合成であり、実 DB の
再計算・実 GCS の発行・IAM の独立性は未検証。実発行／実効主体を検証するコネクタも
未接続のため、手動 worker の成功発行、週次、本番起動は引き続き OFF。

## 独立週次証跡の保護された読取り入口（未稼働）

`npm run audit:review-scheduled -- --help` は使用法だけを表示します。
引数なしの入口は既定で停止し、`AUDIT_SCHEDULED_REVIEW_ENABLED=true` と対象環境を
明示した別の読取ホストに限定します。本番の追加ガードは
`AUDIT_SCHEDULED_REVIEW_PRODUCTION_APPROVED=true` です。今回、値を設定したり、
定期実行・手動の発行 worker・独立監視の稼働設定を変更したりしていません。

旧 #527 の readback を最新 main に接続する入口です。標準入力に、監査責任者が独立した
信頼起点から固定した承認と短命な署名済み観測パケットを受け取ります。承認の SHA-256 と Ed25519 の公開鍵 SPKI の SHA-256 を独立に固定し、
正規 JSON bytes と署名を検証します。署名者は実効主体、GCS の新規 create-only
交換、GitHub の対象週・全ページ／全 attempt、対象成功 receipt の正確な generation
を**現実の提供元で先に確認**しなければなりません。署名はその認定の証拠であり、
GCS/IAM の実効権限そのものをこの入口が証明するものではありません。実署名者の
独立性・証跡取得・稼働資格の受入はまだ行っていません。

実機運用時は信頼起点となる別管理の環境設定で次を固定します（実値は記録しない）。

- `APP_ENV`、署名者 SPKI とその SHA-256（`AUDIT_SCHEDULED_REVIEW_SIGNER_SPKI` /
  `AUDIT_SCHEDULED_REVIEW_SIGNER_SHA256`）、その対象承認
  `AUDIT_SCHEDULED_REVIEW_APPROVAL_SHA256`。署名鍵の配置・作成・承認は別工程です。
- 承認と署名に束縛する固定 HTTPS origin `AUDIT_VERIFIER_ORIGIN` と既存
  `CRON_SECRET`。新規 snapshot の begin ではなく、承認済み UUID の page/recompute
  のみを既存内部 API で読取ります。
- 実効主体が異なる読取権限だけの短命アクセス token 2本
  `AUDIT_REVIEW_ARCHIVE_READ_TOKEN` / `AUDIT_REVIEW_INDEPENDENT_READ_TOKEN`。
  発行主体と独立 receipt 読取主体が同じなら拒否し、2 token の SHA-256 と署名済み
  実効主体を照合します。GCS は固定 bucket の GET/list だけ、redirect 禁止。
  token をコマンド引数に渡したり、出力やパケットに含めたりしません。

署名対象は正規 JSON の `audit-protected-scheduled-review:1`。承認内容を包む
`audit-scheduled-gcs-receipt-review:1` は文書4件（window/history/context/
create exchange）の digest、実行回、切替 ID、bucket、pin、発行・読取主体を束縛します。
短命な署名（最大10分）、履歴観測の鮮度（署名時点から最大30分）、1回の読込上限
120 KiB／各文書16 KiB／stdin待機10秒・読戻し30秒を適用します。署名と承認を
通過する前はネットワークを呼び出しません。正規 receipt bytes、現行 generation、
外部 archive の全量再生、固定 snapshot 全ページと v1 再計算、終端照合の全てが
一致した場合だけ `audit_scheduled_review_verified_current_receipt` (終了0) を
返します。未保全の末尾・過去v1異常・欠損・別attempt・不確かなcreate・期限切れ・
通知や通常実行の成功だけでは合格にしません。合格は**固定された1回の読戻し証拠**
であり、全履歴の遡及保証や稼働許可ではありません。その他の結果は非ゼロです。

合成実入口では非空v1・v2 事象、実行回境界と大きい generation、独立 GCS 2読取
adapter、既存 page/recompute transport、署名・pin・異なる主体と token の対応、
欠損・拒否・書込なしを検査します。本物の実効主体、GCS の確定新規発行、独立署名・
履歴の提供基盤、100,000件負荷・snapshot保持／回収、独立定期監視／実通知・
#150 の実環境受入は未検証です。成功 receipt をまだ発行しない既存 worker や
未稼働 schedule を、この合成検証で本番成功に読み替えないでください。
