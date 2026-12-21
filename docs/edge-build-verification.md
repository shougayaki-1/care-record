# Supabase Edge Functions の独立検査（#322）

対象は `supabase/functions/care-record-mcp/index.ts` とその依存です。`tsconfig.json` が Edge Functions を Next.js の型検査から除外する状態は維持します。この検査で Staging・本番の関数配備、OAuth の本人確認、DB/RPC の権限や業務処理を通したことにはしません。それらは [MCPの契約試験と運用](mcp-testing-and-operations.md) と #312・#313 で別に扱います。

## 合成契約（Node.js 24、既存 npm 依存）

```sh
node --test scripts/edge/*.test.mjs scripts/security/mcp-contract.test.mjs
```

実際の Edge エントリーを読み込み、SDK と認証・接続のラッパーだけをローカルで置き換えます。`Deno.serve` はハンドラーの捕捉だけで、起動しません。通信、DB呼び出し、業務ツール呼び出しはしません。実際の登録定義から Zod の入力スキーマを取り出し、既存の `tools/list` 検査を共用して、ツール集合・選定項目・種類の注釈と本人認証ラッパーの組み合わせを照合します。これは SDK の実際のシリアライズやOAuthの動作を再現したものではありません。Node の Zod は既存アプリの lock に従います。

専用の `edge-contract.yml` は、Edge ソース・検査・既存 npm の lock などを変更したときだけ、既存 GitHub ホステッド Ubuntu の別ジョブでこの合成契約を走らせます。Next.js の `ci.yml` や #323 の対象判定は変更しません。依存の準備は lock に従う `npm ci --ignore-scripts` で分離し、検査本体は外部ネットワークのない Linux 名前空間で、元の実行UID/GID・補助グループ無し・最小環境で実行します。名前空間の作成に失敗した場合は通信可能な代替実行をしません。パスフィルタ付きのため、変更に関係なく常に結果が必要なブランチ保護ルールにはこのまま追加しません。合成契約が成功しても下記の Deno ビルドや実認証・配備の成功を意味しません。

## 固定版ツールチェーンのビルド

承認のある環境に [Deno 2.9.9](https://github.com/denoland/deno/releases/tag/v2.9.9) と、この Edge ソースの公開依存を解決済みの専用 Deno キャッシュと、リポジトリの [検査用 lock](../scripts/edge/edge-deno.lock) とバイト単位で一致するコピー（キャッシュディレクトリ直下の通常ファイル `edge-deno.lock`）が**事前に**用意されている場合のみ実行します。インストール、キャッシュ取得、DB起動やリンク、秘密値の設定はこのコマンドでは行いません。バージョン照合・型検査・束ね処理は、ネットワーク制限用プロセスを作成できる macOS (`sandbox-exec`) または Linux (`unshare` のユーザー・ネットワーク名前空間) が前提です。OS 設定の変更や権限の昇格は行いません。

```sh
EDGE_DENO_CACHE=/absolute/path/to/isolated/cache node scripts/edge/build.mjs
```

- `PATH` の絶対ディレクトリから実行ファイルを一度だけ解決し、実行先の絶対パスを取得します。バージョン照合も含むすべての Deno 実行を同じ OS のネットワーク遮断で包み、同じ解決済みパスを使います。固定版でなければ実行を止めます。Next の設定・環境変数を引き継がない一時ディレクトリで、実エントリーを `deno check --cached-only` と `deno bundle` に渡します。ホスト側の両コマンドには、一時領域に複製したリポジトリの lock と `--frozen-lockfile` を指定します。キャッシュの lock が欠落・不一致なら解決・生成に進みません。[固定版の CLI 定義](https://github.com/denoland/deno/blob/v2.9.9/libs/cli_parser/src/defs.rs) では `bundle` に `--cached-only` がないため、キャッシュ制約を通信遮断とはみなさず、両方の処理を OS のネットワーク遮断下で実行します。遮断を確認できなければどちらも実行しません。空でない成果物が生成された場合だけ `edge_build_ok` を記録し、一時成果物を片付けます。バンドル本体は実行しません。
- この検査ではツールと依存グラフを固定し、lock の変更をコードレビュー対象にします。現行の配備ソースの npm/JSR 指定は範囲指定のままです。Supabase の配備時に同一依存・同一バンドルになる保証はありません。CI へ接続する際は、使用した依存解決結果・キャッシュの出所と候補 SHA を記録してください。
- `deno_missing`、`deno_version_mismatch`、`edge_cache_required`、`edge_lock_required`、`edge_lock_mismatch`、`edge_network_sandbox_unavailable`、`edge_lock_outdated`、`edge_lock_unreadable`、型検査・束ね処理の失敗はすべて非ゼロ終了です。合成契約やランチャーの模擬テストの合格を、実ビルド合格に読み替えません。

### 実行可能なコンテナーが事前に揃っている場合

Linux のローカル Docker Engine に**読み込み済み**の公式 Debian 系 Deno イメージ（実際に Deno 2.9.9 を含むダイジェスト）と、対象依存を解決済みの専用キャッシュの作業コピーを使用します。タグ指定・イメージの取得・依存の取得は行いません。キャッシュには npm と JSR で解決した内容と、リポジトリの lock と一致する `edge-deno.lock` が必要です。型検査と束ね処理には、一時領域に複製したリポジトリの lock をキャッシュとは別に読み取り専用でマウントし、両方に `--frozen-lockfile` を渡します。古い Mac の共用キャッシュを直接渡さないでください。

```sh
EDGE_DENO_OCI_IMAGE="ghcr.io/denoland/deno@sha256:<承認・読み込み済みダイジェスト>" \
EDGE_DENO_CACHE="/absolute/path/to/dedicated-cache-copy" \
node scripts/edge/build-oci.mjs
```

[Docker のネットワーク無効化](https://docs.docker.com/engine/network/drivers/none/)と[ダウンロードしない実行](https://docs.docker.com/reference/cli/docker/container/run/#pull)を同時に指定します。ホストから持ち込むのは読み取り専用の Edge ソースと lock、および専用のキャッシュコピーだけです。コンテナーは非 root、ビルド結果は一時領域に出力し、空でない場合だけ合格とします。Deno のバージョン不一致・未読込イメージ・キャッシュ不足・コンパイル失敗は合格にしません。ダイジェスト・キャッシュの生成手順・対象 SHA を運用証跡として別に記録してください。

現在の専用 CI は合成契約のみです。GitHub ランナーへ同じ固定版 Deno イメージと依存解決済み専用キャッシュを準備するための出所・取得と、独立したビルドジョブの実行は別途確認してください。配備ソースの範囲指定を保持しているため、CI の依存解決結果は本番の配備と同一とは限りません。

### 対象プラットフォームのキャッシュ準備

承認済みの公開依存を取得できる専用一時環境でのみ、固定 Deno と frozen lock を用いて依存を準備します。`deno cache` だけでは、Deno が bundle の初回実行時に使うプラットフォーム別の esbuild を準備しません。同じ専用キャッシュで `deno bundle --no-config --lock=<リポジトリlockのコピー> --frozen-lockfile --node-modules-dir=none --platform=deno --output <一時ファイル> supabase/functions/care-record-mcp/index.ts` を一度実行し、出力を実行せず削除します。準備時の成功は検査結果に含めず、その後に通信遮断付きの `build.mjs` を実行します。Mac のキャッシュを Linux 用に流用しません。Mac の `edge_bundle_tool_cache_required` は専用キャッシュの準備不足を示し、通信可能な代替実行は行いません。

### 固定グラフの初期確認

検査用 lock は main `aa45d5a8` の未変更 Edge エントリーについて、既存の公開 npm・JSR キャッシュの隔離コピーを用い、Deno 2.9.6 の cached-only 型検査で作成しました。同じキャッシュからロックを凍結して実エントリーを再型検査しました。Deno 2.9.6 はグラフ生成・予備確認にだけ使用し、固定版 2.9.9 の実ビルド合格とは扱いません。2026-12-21 JST、Mac arm64、Node 24.12.0、公式 npm 配布の Deno 2.9.9、main `2d78a03c49b30c30cdb9dc84e44746f6e7857e43` の Edge ソースで検証。lock SHA-256 は `31d3384e0d3f4aac08654e2f149c9149fa7b23c7104fea3336d55a73db01ad29`。専用キャッシュに公開依存と esbuild 0.25.5 を準備後、既存 macOS のネットワーク遮断配下で型検査と bundle が完走し、`edge_build_ok` を確認しました。Linux・GitHub CIの実ビルド、実OAuthと配備は未検証です。

記録例: 候補 SHA / Node 版 / 固定 Deno 版 / 合成契約 / 実型検査・実束ね処理 / CI run / 実 OAuth・配備は対象外。実 UAT の所有者や認証情報は証跡に含めません。
