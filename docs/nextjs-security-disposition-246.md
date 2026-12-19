# Next.js依存更新の確認記録（#246）

## 2026-12-18 JST：コードで確認できたこと

- [main `217fd7f9`](https://github.com/shougayaki-1/care-record/commit/217fd7f98675f405159a69c8c330750cc61a55d7) の `package.json` と `package-lock.json` で `next`、`@next/bundle-analyzer`、`eslint-config-next` が 16.4.6 で一致。依存更新は [PR #247](https://github.com/shougayaki-1/care-record/pull/247)（merge `89142b7`）で統合済み。
- [Next.jsの11月公式告知](https://nextjs.org/blog/november-2026-security-release) の16系での修正版 16.4.5 以上を満たす。#247の既存証跡には依存インストール・型・lint・unit・UI・buildの成功がある。今回はそのCIや検証を再実行しておらず、対象環境への配備を意味しない。
- [12月15日の別の公式アドバイザリ](https://github.com/vercel/next.js/security/advisories/GHSA-rq6j-fh97-5944) は16.4.6を含む版範囲を対象とする（16系記載修正版: 16.5.2）。自己ホスト時の特定のカスタム出力設定が条件。mainの `next.config.ts` にカスタム出力指定は確認できないが、実配備設定は読んでいないため、両環境についての影響なし判定は保留する。攻撃再現を完了条件にしない。

## 配備・クローズ判定の手続き（未実施）

1. Production/Stagingそれぞれの対象projectと現在の有効なdeploymentのソースSHA・確認日時を、権限ある担当者が読み取りで確認する。ステータスだけでなくコミットとの紐付きを記録する。
2. 各配備SHAのlockfileを確認し、利用可能なら既存のビルドログまたは由来が確認できるビルド証跡と突合する。ソースSHAや実効依存が固定できない環境は「未確認」とする。トークン・環境変数の値・利用者情報は記録しない。
3. [公式告知一覧](https://github.com/vercel/next.js/security/advisories) と対象環境の実効設定を照合する。11月の修正版配備の検証と、12月以降の個別告知の適用・緩和・更新判断を分けて記録する。新しい修正版が必要な場合は審査し、依存の関連パッケージを同じ版で更新する別PRを用意する。運用への反映とE2Eは事前承認が必要。
4. Issueへの受け入れ証跡は「環境・時刻・ソースSHA・確認できた依存バージョン・参照した公式告知・必要な残作業」のみ。コード差分だけで閉じない。

このPRは記録と判断手順のみ。依存、Next.jsアプリ設定、Vercel環境、配備を変更しない。
