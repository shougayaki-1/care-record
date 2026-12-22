# #395: 空DBジョブで独立した準備を重ねる

## 変更前の観測

同じCI構成の、既存の成功run・各attempt 1の例です。全量と通常差分では選択が違い、同じSHAのA/Bではありません。値はGitHubのUTCステップ時刻と、既存の合成E2Eフェーズタイマーに基づきます。

| 既存run | 通常CIの壁時計 | 空DBジョブ | 空DB起動 | HTTP用の依存取得 | 専用HTTP認可 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [#536 全量](https://github.com/shougayaki-1/care-record/actions/runs/51072685471) | 427秒 | 285秒 | 92秒 | 17秒 | 80秒 |
| [#535 重要E2E](https://github.com/shougayaki-1/care-record/actions/runs/51071710956) | 339秒 | 309秒 | 112秒 | 12秒 | 85秒 |

全量runの最長はMobileの389秒で、空DBは最長経路ではありません。重要E2Eのrunでは空DBジョブが最長です。別の重要E2EジョブではDB起動64.9秒、ビルド28.2秒、Playwright26.0秒、停止12.4秒。そこにはすでにnpmとイメージ取得の重ね合わせがあります。今回の改善対象はそれとは別の**空DBジョブ**に残っている直列処理です。

## 候補

空DBマイグレーションのSupabase起動と、後段の独立したHTTP認可テスト専用の `npm ci --omit=dev --ignore-scripts --no-audit --no-fund` は互いの成果物を使わないため、同じ一時runner内で重ねます。一方は既存の専用コンテナを起動し、他方は同じlockfileに従い作業ツリーのNode依存を準備します。両コマンドを各1回、引数・CLIバージョンを変えずに実行します。ほかのnpmインストールや監査の設定は変えず、DBデータ・認証状態・ビルドを共有、再利用しません。

成功には両方の正常終了が必要です。通常失敗の場合も両方を待ってから失敗するため、既存の `always()` 停止が、まだ起動中の処理と競合しません。取消に備え、手続きの実行プロセスで直接シグナルを受け、専用の2プロセスグループへ中断を伝えます。GitHubの強制終了後まで停止を保証するものではありません。ジョブの既存タイムアウト・停止・設定復元・専用HTTPスタック・検査順序、pgTAP、監査、認可、既存DBアップグレード、E2E、required判定は維持します。

## 評価・判定

- 既存の観測では、競合なく直列の短い側を覆える理想上限はこの2件で12〜17秒です。全体CIが同じだけ短くなるとは限りません。GitHub Actionsでの変更後実測はありません。
- 候補は2つの経過時間を固定ラベルの秒で出すだけです。画面のruntime挙動、DB/RLS・監査品質、既存テストの対象を変えず、資格情報や環境変数を新たに出力しません。
- 別途承認された比較では、同じSHA・lockfile・Supabase CLI・runner image・合成fixtureで、同じキャッシュ区分の連続比較を行います。旧2ステップと新1ステップの壁時計、起動／npmの個別経過、空DB・全CIの壁時計とrunner分、途中失敗・取消後の終了・既存全ジョブの結果を比較します。可能なら `npm` とDockerのCPU／ディスク／ネットワーク競合も観測し、開始の悪化で利益が打ち消される場合や失敗・取消の振る舞いが不確実なら採用しません。速度改善率やP90の達成は、独立した反復の証跡が揃うまで報告しません。
- 切戻しはこのworkflowとhelperの差分を戻し、起動とnpmを以前のステップ位置に戻すだけです。外部設定や保護・必須チェックを変更しません。

参照：[GitHub Actionsの取消](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-cancellation)、[Node.jsの子プロセス](https://nodejs.org/api/child_process.html#optionsdetached)、[npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/)。
