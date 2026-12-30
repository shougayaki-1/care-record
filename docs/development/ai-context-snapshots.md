# AI向けソーススナップショット

実装の正本は Git のソース（`src/`、有効な `supabase/` 等）です。生成されたAI向けコピーを実装・migrationの判断に使ったり、コミットしたりしません。旧コピーは[分離直前のGit履歴](https://github.com/shougayaki-1/care-record/tree/f47ccedb2f3885513dde1b04853c9c52f5cf7118/ai_context_output)から参照できます。旧migrationの保管場所と監査経路はこの整理の対象外です。

必要なときだけ、対象をコミットした状態でリポジトリルートから実行します。

```sh
node collect_code.js --dry-run
node collect_code.js --split-only
```

- 入力は開始時点の `HEAD` に記録されたファイルです。手元の未コミット変更、未追跡ファイル、シンボリックリンク、環境ファイル、Supabase CLIの一時状態は取り込みません。意図した差分を含めるには、その差分を確認してリポジトリのルールに沿ってコミットしてから実行します。
- 生成先は Git 管理外の `ai_context_output/<短いコミットSHA>-<一意なサフィックス>/` です。既存の出力は書き換えず、削除もしません。`manifest.json` に元の完全なコミットSHAと各ファイルのGit blob IDを記録します。マニフェストがない出力は処理未完了です。
- 生成先のルート `ai_context_output`（大文字・小文字だけが違う名前を含む）が現在のコミットまたは Git インデックスで追跡されていれば、試行（`--dry-run`）も生成も中止します。トップレベルのパス情報だけを照合し、検査できない場合も出力せず、追跡済みの生成物の本文や個別パスを表示せず、既存のファイル・追跡・履歴は変更しません。Gitへの手動追加をその場で止める仕組みではありませんが、必須CIの既存追跡境界検査は、対象ルートがインデックスにあれば拒否します。出力のファイル名・本文をCIに表示しません。
- 分割ファイルは `split/` に元の相対パスを保持して配置します。既定では統合ファイル `all_source_code.txt` も作ります。 `--split-only` で統合出力を省略、`--max-file-size=BYTES` でサイズ上限を指定できます。
- 出力は手元の参照用です。実データや認証情報を加えず、共有・外部サービスへのアップロードは内容と宛先を確認してから行います。

`supabase/.temp/` と `supabase/supabase/.temp/` の新しい未追跡ファイルは無視します。既に追跡されているCLI一時メタデータは、無視設定だけでは追跡が外れません。現在の追跡済みファイルは公開差分に値を出さないため、この変更ではそのままにしています。追跡解除は依存と公開範囲を確認したうえで別に行い、開発端末のCLI状態や既存の履歴を消去しません。


## #324 整理範囲（確認時の main `7804bc639fb42fd7bdd785325d1232307fea5315`）

| 対象 | 正本・参照 | 追跡状態と扱い |
| --- | --- | --- |
| `AGENTS.md`・`CLAUDE.md`・`.claude/rules/`・`.env.example` | リポジトリの作業ルール・設定例。生成コピーと混同しない。 | 追跡を維持。このコマンドは修正・解除しない。 |
| `ai_context_output/` | `node collect_code.js` で生成。正本は対象コミット。旧コピーは上記の履歴を参照。 | mainの追跡は0件。Git無視のまま、追跡済み・ステージ済みの同名のルートがあれば大小文字にかかわらずローカル生成を止める。 |
| `supabase/.temp/`・`supabase/supabase/.temp/` | Supabase CLIのローカル状態。使い捨ての認可fixtureはリンク状態ファイルの有無を確認する。 | 計18件を追跡。このうち17件は整理候補で、[開発手順](../development.md)のパス限定の事前確認対象。実ファイル・追跡・履歴は変更しない。 |
| `supabase/.temp/postgres-version` | 監査切替復元のDBイメージ指定。 | 上の18件に含まれるが整理候補ではない。 |
| 旧SQL・監査経路 | `supabase/migrations/old/` の44件と[監査切替手順](../audit-cutover-runbook.md)。 | 対象外。履歴・経路・設定を維持。 |

判定はパスと参照のみです。2つの一時ディレクトリ下の18追跡パスについて、DBイメージ指定1件と、生成キャッシュ／リンク状態の候補17件を区別しています。マーカーは復元Runbookから、リンク状態は隔離認可fixtureの「有無」検査から参照されます。リポジトリ外のCLI利用状況、現場ごとのローカル参照、各候補の本文は確認していません。このため、追跡解除、履歴の書換え、既存の一時ファイルの削除は行いません。

### CLIを整理する前の参照確認（main `f1aa3e39`）

本数はGitの追跡パスだけで再確認した値で、CLIファイルの本文は不要です。[対象パスの正本](../../scripts/ci/supabase-cli-temp-paths.mjs)の17候補を、確認先の異なる2群に分けます。

| 対象 | 件数 | 参照確認と判断 |
| --- | ---: | --- |
| `project-ref`、`linked-project.json`、`pooler-url` | 6（各2ディレクトリ） | [使い捨てfixture](../../scripts/db/disposable-auth-fixture.mjs)と[勤怠cohort](../../scripts/db/attendance-v2-cohort-gate01.mjs)は**指定した作業先**で同名ファイルの存在を検査する。リポジトリの6ファイルを直接必要とするという意味でも、どのcheckoutからも消してよいという意味でもない。 |
| CLI・サービスの版とmigration情報 | 11 | 2ディレクトリの `cli-latest`、`gotrue-version`、`rest-version`、`storage-migration`、`storage-version` に、**入れ子側のみ** `postgres-version` を加えたもの。ローカル利用中のCLI・外部ジョブの参照はGit内の検索では判定できない。 |
| 直下の `supabase/.temp/postgres-version` | 1（候補外） | [復元手順](../audit-cutover-runbook.md)が使うDBイメージ指定。同名の入れ子側と区別し、必ず維持する。 |

**切替は保留。** 各checkoutの利用者・CI外のジョブによる利用と、[既存手順](../development.md)での私有の控え・復元可否を確認してから、別差分で17候補だけを検討します。ファイル名一覧や控えの検査が通っただけでは解除しません。今回確認した旧SQL44件、監査経路、Git履歴は対象外です。

## ローカルworktreeの容量保全（#324）

多数の個別worktreeに同じ依存の物理コピーが増えることを避ける。既存の
生成ソース、Supabase CLI、VM、Git履歴の保全とは別の、開発用依存と検証生成物
に限定する。容量改善の実測では論理量・allocated・実空きの前後差を別に扱い、個人端末の具体的な値はリポジトリ外の承認済み証跡に保全する。

作業開始前に、対象worktree以下の `package.json` と `package-lock.json` の
SHA-256を比較する。両者の一致は必要条件で、依存導入済みの証明ではない。
Node実版/ABI、プラットフォーム/CPU、npm実版、導入プロファイル（npmrc、
環境、optional dependencies、lifecycle許可等）と真正な導入成功証跡、
提供元と対象の停止確認が一致して初めて再利用候補にできる。
既存の依存・symlink・壊れた対象は自動で上書きしない。
同じAPFS volume上のclone（書込みを分離する）を優先し、
共有symlinkは提供元の不変性と利用側が書き込まないことを別々に強制できる場合のみ。
通常のVitest等が依存の下へcacheを書き込むため、無条件の共有はしない。
不足時は個別導入を検討する。ネットワーク/導入、clone、link作成はこのツールから行わない。
選択純粋契約は `scripts/codex/lib/workspace-storage.mjs` にある。実行時証跡の供給元は
まだ自動化workerへ未接続で、比較用のhashだけから供給元を自動選択しない。

終了時には、対象を限定して読み取り専用の棚卸しを行える。

```sh
node scripts/codex/workspace-storage-inventory.mjs /path/to/registered-worktree /path/to/another-worktree
```

- 現在repoの登録worktreeを最大16、明示指定のみ。repoの状態、追跡済み/ignore確認、
  node_modules、.next、coverage、test-results、playwright-report、blob-report、storybook-staticだけ。
  .env、DB、CLI状態、VM、原本、監査、ai_context_outputには触れない。
- cache別の概算はファイルの論理バイト数と報告時の512B block数。clone/reflink、
  hardlink、quota等で実解放量とは異なる。50,000項目に達するか読取り不能なら不完全と表示。
  依存内のリンク・別filesystem・解決先が異なるreparse等は辿らず、他の通常ファイルの集計は続行する。
  `enumerationComplete` は上限内で列挙が終わったことだけを示し、`complete` は除外項目があればfalse。
  除外数（`skippedLinks`・`skippedMounts`・`skippedOther`）を見て、部分値を総容量・解放可能量と誤認しない。
  登録外のリンク/他プロセス/同時変更は
  完全には判定不能なので読み取り中にも変更され得る。
- CLIは稼働確認を推測せず全件を保全とする。親の真正な停止確認を持つ場合でも、
  dirty/追跡済み/ignore不明/共有/不完全は保全。停止済みで問題が見つからないものも
  review-onlyで、削除権限を付与しない。再開に必要な依存の再検証、検証結果の保全、
  複数worktree/外部参照の照合を明示した別承認が必要。
- Git操作によるreset/clean、cache削除、clone/コピー、依存導入、CI/VM操作は一切しない。
  cronや自動workerへの接続も未実装。実機APFS再利用・容量・速度改善の受入は別途行う。


## 退役worktreeと容量の保持計画（提案、運用変更なし）

### 容量計測と保全の原則

#324本来の生成物・CLI追跡防止は、#407・#410・#489と既存PR #536（CLI控えのverify、CIの追跡検出）が担当する。その変更・受入条件は再実装しない。以下はローカル容量の補完であり、#324/#536のIssue完了を意味しない。

- 再生成可能と判定したキャッシュのallocatedは、実空き増と同じではない。APFS clone・hardlink・同時処理の影響を独立測定していなければ、両者の差をclone効率や再生可能性、削除許可の根拠としない。説明用の架空例として、パス単位allocatedが10GiBでも実空きの増分が2GiBということがある。これは容量予測、実測結果、特定端末の値ではない。
- 停止VMでも、再生成可能な試行VMと唯一の原本を持つVMを区別する。後者の保存場所・暗号化・鍵の回復性・source/destinationの照合・read-only再マウント・復元手順・関連証跡を独立に確認し、承認された対象だけを個別整理する。実稼働VMには触れない。コピー・読戻しの成功だけで実起動・業務復元の成功を主張しない。
- 報告には同一volume、同じ観測条件での実空き（前後・時刻）、論理量、allocated、共有/除外/上限、前後の対象数を分ける。具体的な端末・VMパス、実測値、稼働識別子、暗号化アーカイブ及び鍵の回復情報は、権限管理されたローカル証跡のみに記録し、Git/PR/CI artifactに転記しない。専用VM原本、DB、設定、監査、外部ディスク、資格情報はこのinventoryの対象外。過去の個別承認を今後への恒久削除権限にしない。

### 作業の開始・終了時のゲート

1. 1 Issue=1 branch=1 worktree（調査のみなら既存の読み取りを優先）。親が作業中・検証中・CI待ち・退役候補を記録する。開始時、同一リポジトリの登録一覧、branch/HEAD、base、pending PR/未コミット、親からの停止確認、空き容量を照合。`npm ci`は必要な実装/検証開始時に限定。APFS clone再利用は上記証跡が合った時のみ別承認で、通常の共有symlinkによる書込競合を避ける。
2. CI待ち/レビュー待ちはコードに変更がない場合でも自動退役しない。試験再開点、Git差分/未追跡、PR head/base、CI証跡、合成原本の場所を親が確定する。独立レビュー済みでも最新head・branchの到達可能性、remoteへの保全（必要時）、未pushコミット、lock/prunable、利用中プロセス、外部からのリンク、エージェント/スケジュールの再開点を確認する。Gitがcleanだけではignored原本の保全確認にならない。
3. **保持分類**: 再生成可能な依存/ビルドは停止・再生成証跡・全参照確認後だけ個別review候補。coverage/test-results/reportは受入の原本になり得るので独立保全・照合後のみ候補。共有リンク元・特殊ファイル・不完全な棚卸し・未確認参照は保持。ソース/branch/clone metadata/ignored原本・DB/VMディスク・秘匿ファイルは対象外。退役済みworktreeでも削除を承認するまで保持する。
4. 退役承認は対象の完全なパス・HEAD・停止・作業owner・既存証跡の復元可能性・サイズ見込みをまとめて一度に。自動削除、`git clean -fdx`、`git worktree remove --force`、リンク元/広域キャッシュの一括削除は行わない。登録外のcloneは個別責任範囲で再照合する。誤操作を防ぎ、合成テストの一時ディレクトリ以外で削除試験しない。
5. 空き容量の閾値は端末の総容量・同時実行数・検証負荷で設定可能な運用例とする。たとえば6並列を想定した120GiB未満の警告、80GiB未満で重い新規依存導入/VM作成を親レビューへ回す案（架空の調整可能例であり、固定条件・実端末の値・実装された強制条件ではない）。容量に余裕がない場合、既存の安全なsource-onlyタスク・CI待ちの別作業を続ける。測定は開始/終了/大量検証前、通常の週次レビューでよい。常時scanや自動削除は不要。

### Codex-managed worktreeの設定案（未適用）

[OpenAI公式 Worktrees](https://learn.chatgpt.com/docs/environments/git-worktrees) の2026-12-26確認内容: local-managed worktreeは既定15件の保持制限があり、設定で変更・自動削除停止が可能。ピン留めと進行中のchatは自動削除から保護されるが、archiveや上限超過で自動整理され、スナップショット復元の提供はある。保持されるignored原本/検証環境の完全性はこの仕様だけでは立証できない。Settings > WorktreesのWorktree rootで保存場所変更も可能。

- 重要chatをpin、未確定のchatをarchiveしない。個別退役ゲートが整うまでは自動削除を停止する案（設定は変更しない）。安全な運用を確立できたら件数上限を6並列+レビュー余裕3程度から調整する。個別退役承認を迂回する設定にはしない。
- `.worktreeinclude` は必要最小限のignored setupのみに限定し、node_modules、.next、受入原本、VM、資格情報を一括複製するpatternを置かない。Codex-managed localと手動Git worktreeでは挙動が異なる。保存先移動が必要なら新規専用APFS volumeを実測評価してから変更する。既存ExFAT上への直接移動や既存暗号化保全vaultへの開発用writeは提案しない。

未達: 自動worker実行前の容量ゲート、現行設定の確認、APFS cloneによる依存再利用の実地速度/容量測定、Codex-managedの復元試験、全登録外参照証跡。別承認・実行環境で検証する。ここでは設定変更、削除、インストール、外部操作を行わない。
