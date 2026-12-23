# 本番監査アーカイブ専用のキーレス書込認証

実装候補の既定値は従来どおり。設定・IAM・配備・本番接続試験を行った
ことにはならない。週次検証、旧定期実行、他のGCS利用、削除、DB切替を変更しない。

| 設定 | 固定する値 |
| --- | --- |
| `AUDIT_ARCHIVE_STORAGE_AUTH` | 新経路だけを選ぶ場合は `vercel-wif`。省略または `legacy` は従来経路 |
| `AUDIT_ARCHIVE_VERCEL_TEAM`, `AUDIT_ARCHIVE_VERCEL_TEAM_ID` | 正式なチームslugと不変ID |
| `AUDIT_ARCHIVE_VERCEL_PROJECT`, `AUDIT_ARCHIVE_VERCEL_PROJECT_ID` | 本番プロジェクトの名前と不変ID |
| `AUDIT_ARCHIVE_VERCEL_GIT_SHA` | レビュー済み配備の40桁SHA。実配備側git refは `main` 固定 |
| `AUDIT_ARCHIVE_WIF_PROJECT_NUMBER`, `AUDIT_ARCHIVE_WIF_POOL`, `AUDIT_ARCHIVE_WIF_PROVIDER` | 専用GCP WIF providerの所属番号・pool・provider |
| `AUDIT_ARCHIVE_WRITER_SERVICE_ACCOUNT` | `cr-audit-writer-production@<GCP_PROJECT_ID>.iam.gserviceaccount.com` |
| `AUDIT_ARCHIVE_WRITER_BUCKET` | 本番の既存設定 `GCS_AUDIT_BUCKET` と一致する専用10年bucket |

既存の `APP_ENV=production`、`EXPECTED_GCP_PROJECT_ID`、固定control、
archive modeの検証や `CRON_SECRET` は引き続き必須。外部接続OFF、Vercel
ビルドやローカル起動、production以外、Git情報なしは拒否する。トークンは
Vercel Functionのリクエストコンテキストにある `x-vercel-oidc-token` だけを
読み、環境変数からのトークン、共有静的鍵、ADCにはフォールバックしない。
以前のGCS設定値は他経路のため残せるが、この専用経路では利用しない。

本番 Function の OIDC トークンは [Vercel の有効期間の仕様](https://vercel.com/docs/oidc/reference)
に合わせて発行から失効まで最大 7,200 秒とする。未来の発行・有効開始時刻、
残り 30 秒以下、時刻の逆転は拒否する。Google STS の応答は最大 3,600 秒、
IAM への要求は 600 秒のまま。開発用トークンやビルド時の環境変数は使用しない。

## プロバイダ側の条件 (未設定・未検証)

チーム固有issuer `https://oidc.vercel.com/<team>`、許可audience
`https://vercel.com/<team>` とし、WIF側も `sub`（正確なteam、project、
production）、`owner_id`、`project_id`、`environment` を一致させる。
アプリ内でJWT claimを読んだだけでは署名を確認したことにしない。Google STS
が実トークンと署名、issuer、audience、WIF条件を拒否できることを切替前に
確かめる。Vercelの署名済みclaimにはGit ref/SHAは含まれないので、これらは
Vercel system variablesで別に照合する。Vercel側の本番ブランチ保護・配備権限
制限は必須。Git ref/SHA をGoogleが検証するとは扱わない。

WIFの成員指定は単一のexact subjectを指定し、pool全体やteam全員に付与しない。
専用SAには本番専用bucketの archive prefixに限ったcreate/get、control prefix
のget、必要な専用bucket内listだけを許す。削除、上書き、control書込みと他の
バケットは許さない。controlの管理・読戻し・週次verifierの資格を共有しない。

実行中のSTS tokenはGoogle IAM Credentialsに限って渡す。GCSにはそこから発行
された専用SAの短期アクセストークンだけを送る（要求600秒、リクエスト内のみ
保持）。転送先は固定HTTPS、redirect不可、レスポンス・時間制限あり。旧route
を止める仕組みではないため、別途provider側の入口停止とdrainが必要。旧系列の
全量読戻し、初回完全保全、外部controlとの照合は本番でそれぞれ確認する。

資料: [Vercel OIDC reference](https://vercel.com/docs/oidc/reference) /
[Vercel GCP federation](https://vercel.com/docs/oidc/gcp)。

## 有効化前の稼働条件

以下はローカルの合成テストで代替できない。ひとつでも未確認なら
`AUDIT_ARCHIVE_STORAGE_AUTH=legacy`（または未設定）のまま変更を反映し、
専用経路・圧縮書込・新cronは開始しない。

- 本番Vercel Cronの実入口と独立監視ホストからのHTTPS呼び出しのそれぞれで、
  Vercelが提供したruntime OIDCが検証され、想定した専用SAで必要な読出しを
  完了できることを承認済みの段取りで確認する。呼出し側でOIDCトークンを
  コピー・保存・手動追加しない。現在の `scripts/audit/monitor.mjs` は通常の
  CRON認証と環境だけを送り、Vercelからのruntime OIDC提供を実証していない。
  `mode=health` も同じ専用経路を使い、欠落なら非成功。認証を緩めて
  監視だけ通さない。退役済みのVercel production deploymentが以前の
  project/environment claimで新しいGCP経路へ入れないことも別途確認する。
  同じプロジェクトの旧実行主体を署名claimで区別できない場合、provider側で
  旧配備を無効にするか、専用writerを他のproduction配備から分離する条件が
  必要。古いアプリのローカルガードやprovider名の非公開だけに依存しない。
  Git SHA/refをVercelのトークンが署名しているとは扱わず、クライアントから
  送った自己申告値も使わない。
- SHA pinを通常の自動昇格に任せない。本番として動く保全用の配備を対象SHAに
  固定し自動昇格を防ぐか、レビュー済みSHA・設定pin・保護された配備を同一
  リリース手順で準備してから切り替える。既存配備の環境変数が更新されると
  想定しない。定期起動を切り替える前に対象配備のSHA、期待pin、外部control、
  両起動経路でのhealth・認証、および旧配備が起動しないことを照合する。
  次のmainへの自動昇格でSHAだけ変わった場合は失敗する設計。直らない場合、
  既定の静的鍵や古い配備に切り替えて解消しない。本番V2適用前は従来の
  保全を維持し、適用後は独立読戻しを維持したV2対応配備へ前進修正する。
  gzipを書いた運用では圧縮対応の読取版を維持する。
- Cold start、STSとIAMの2経路、GCSのmetadataと本文、固定control・baseline、
  実サイズの履歴と新規分、DB処理を**同じ**制限内で実測する。専用経路は認証後から
  health 24秒、保存50秒の共通締切を設け、STS/IAM、GCS、DBの通信に
  取消しを伝播する。個別制限は維持する。応答直前にも期限を照合し、
  期限超過後に成功を返さない。起動時間は含まないため、実配備で
  Function上限60秒、監視30秒に対する余裕または締切と取消しの伝播を
  確認するまで有効化しない。
  HTTP timeoutを未コミットの証明とせず、既存手順でin-flight終了と
  外部receiptを読戻してから再開する。制限を延長して通さない。

固定分類: 不正な選択・pin・環境条件は `not_configured`、認証先からの拒否・
不明応答は `unavailable` とし、いずれも成功や旧資格の再試行にしない。

## 監査専用プロジェクトのビルド（#151）

Vercel の専用 Project で Root Directory を `audit-writer` にし、ルート外の
ソースをビルド対象に含める。依存関係はリポジトリ直下で `npm ci` する。
専用 package の Next.js / React のバージョンは直下と揃える。
`npm run build -- audit-writer` の業務ルートが
`/api/cron/archive-audit-v2` だけであることを確認する。
本体の vercel.json と Cron は引き継がない。Git の自動配備は無効。
レビュー済みの main の SHA を指定した Git 配備だけを使用する。

初期状態では外部連携を無効にし、専用ルートが 503 で停止することを確認する。
本番の認証・監視試験時は上記の条件と固定済み control を照合し、
`APP_ENV=production`、`EXTERNAL_INTEGRATIONS_ENABLED=true`、
`AUDIT_ARCHIVE_STORAGE_AUTH=vercel-wif` を指定する。
`AUDIT_WRITER_PUBLISH_ENABLED` が未設定なら `?mode=health` だけが
既存の認証付きハンドラに到達する。試験中は定期実行を登録しない。
保全開始の承認と旧経路の停止・drain を確認してから、書込を許可する配備でのみ
`AUDIT_WRITER_PUBLISH_ENABLED=true` を設定する。

## 認証失敗の診断

Cron 認証通過後に専用 WIF 経路で例外が起きた場合、サーバーの
`[audit-writer] failure` に続く固定名を確認する。API 応答は従来の分類を維持する。
入力値、ヘッダー、トークン、例外本文、保存先や識別子をログに追加しない。

- `archive_config` は保全設定、`settings` と `runtime` は書込設定と実行環境、
  `git_ref` と `git_sha` は配備元、`account` と `bucket` は接続先の照合。
- `oidc_missing` はリクエストのトークン欠落、他の `oidc_*` は形式、ヘッダー、
  発行元、宛先、主体、所属情報、時刻項目または有効期間の検査。
- `sts` と `iam` は各トークン交換、`storage_scope` は保存先の許可範囲。
  詳細分類がない場合は処理段階（writer_setup、control_read、health、publish）を記録する。

認証前の拒否や通常の未保全判定では出力しない。分類だけで原因を断定せず、
配備設定と照合する。認証要件や許可先は緩めない。

## 初回保存前の独立読取試験

`audit-monitor-preflight.yml` は GitHub ホストからの手動試験専用。main のみに
制限した専用 Environment `production-audit-preflight` に試験用配備と同じ
一時認証値を `AUDIT_PREFLIGHT_SECRET` として設定する。通常の Cron 認証値は使わない。
レビュー済み main の SHA をリポジトリ変数 `AUDIT_PREFLIGHT_REVIEWED_SHA` と
入力 `reviewed_sha` の両方に指定する。配備の SHA と書込停止を実施者が照合する。
試験後に一時シークレットと変数を解除する。スキップは成功に含めない。

成功は固定 HTTPS 宛先で認証済みの未完了応答を確認できたことだけを示す。
保存完了、Vercel Cron の実入口、毎時監視、通知到達は別途検証する。

## 定期保存と監視の分離

専用 Production の監視にはサーバー専用の `AUDIT_MONITOR_SECRET` を使う。
`CRON_SECRET` と異なる値を設定する。同一値では要求を拒否する。
監視の資格情報は WIF 経路の `?mode=health` にのみ使える。
初回 inventory は手動で実施する。baseline 確定後に v2 の完全保存と
独立読戻しを確認してから、試験用の `AUDIT_WRITER_HEALTH_SCHEDULE` を外し、
`AUDIT_WRITER_DAILY_ENABLED=true` を明示した配備で日次保存を登録する。
UTC 00:15 の登録を管理画面で照合する。旧経路の停止は別途確認する。
