# 合成証跡の入口

実データ・Cookie・外部の認証は使わない。ローカルMacの同一Git SHAを切離し、ChromeによるCSS viewport 390/1280幅を使用。通知ポップオーバーのEnter/Escape/focus時の数はfixture内の計測。合成フックは実の記録操作・確認・事業所再取得通知を使う一方、Action・ルータ統合先・一覧DOMは合成。

| ケース | 証跡 | 観察方法・制約 |
| --- | --- | --- |
| 通常の処理完了 | EV-RECORD-APPROVE | 記録と再取得通知。Action境界は合成 |
| キャンセル | EV-RECORD-CANCEL | 確認取消で呼出0 |
| 差戻し | EV-RECORD-REMAND | 処理後は固定帳票一覧、合成起点 |
| 保存失敗・通信エラー | EV-RECORD-OFFLINE | 障害注入、稼働ネットワークなし |
| 圏外 | EV-RECORD-OFFLINE | Chromium offline、合成APIが拒否 |
| 版競合 | EV-RECORD-CONFLICT | Action結果を注入、実DBなし |
| 権限の変更 | EV-RECORD-PERM | 拒否結果のみ、実ロール変更なし |
| セッション切れ | EV-RECORD-EXPIRED | Action結果だけ、実ID発行なし |
| ブラウザの戻る・進む | EV-RECORD-NAV | History APIを使うルータ合成、Next本体ではない |
| 再読み込み | EV-RECORD-NAV | 同じ合成URIから再構築 |
| 詳細の直接アクセス | EV-RECORD-DIRECT | 同じ合成URIの直接開始。運用URL/認可は未確認 |
| 複数タブ | EV-RECORD-TABS | 同一ブラウザ別タブの分離、サーバ同期は未確認 |
| 他者が更新・削除 | EV-RECORD-DELETED | 削除応答の合成、他者更新はEV-RECORD-CONFLICT |
| 処理済み対象がフィルタから外れる | EV-SRC | 処理後の選択クリアとpageクランプのコード照合。動的な一覧DOMは未確認 |

| 証跡 | 種類 | 成立した幅 | 成立未確認 | 画像 |
| --- | --- | --- | --- | --- |
| EV-SRC | repository-static | — | — | — |
| EV-ASTS | independent-static | — | — | — |
| EV-UX531-STAT | inherited-synthetic | — | — | — |
| EV-UX531-BACKUP | inherited-synthetic | — | — | — |
| EV-UX531-NAV | inherited-synthetic | — | — | — |
| EV-UX531-DRAFT | inherited-draft-synthetic | — | — | — |
| EV-RECORD-APPROVE | main-hook-with-synthetic-ports | 390,1280 | — | [EV-RECORD-APPROVE-390](screenshots/EV-RECORD-APPROVE-390.png) [EV-RECORD-APPROVE-1280](screenshots/EV-RECORD-APPROVE-1280.png) |
| EV-RECORD-REMAND | main-hook-with-synthetic-ports | 390,1280 | — | [EV-RECORD-REMAND-390](screenshots/EV-RECORD-REMAND-390.png) |
| EV-RECORD-CANCEL | main-hook-with-synthetic-ports | 390,1280 | — | — |
| EV-RECORD-DELETED | main-hook-with-synthetic-ports | 390,1280 | — | — |
| EV-RECORD-PERM | main-hook-with-synthetic-ports | 390,1280 | — | — |
| EV-RECORD-EXPIRED | main-hook-with-synthetic-ports | 390,1280 | — | — |
| EV-RECORD-NAV | main-hook-with-synthetic-ports | 390,1280 | — | — |
| EV-RECORD-DIRECT | main-hook-with-synthetic-ports | 390,1280 | — | — |
| EV-RECORD-CONFLICT | main-hook-with-synthetic-ports | 390,1280 | — | [EV-RECORD-CONFLICT-390](screenshots/EV-RECORD-CONFLICT-390.png) |
| EV-RECORD-OFFLINE | main-hook-with-synthetic-ports | 390,1280 | — | [EV-RECORD-OFFLINE-1280](screenshots/EV-RECORD-OFFLINE-1280.png) |
| EV-RECORD-TABS | main-hook-with-synthetic-ports | 390,1280 | — | — |
| EV-SB-NOTICE-ERROR | main-storybook-synthetic | 390,1280 | — | — |
| EV-SB-IMPORT-FAIL | main-storybook-synthetic | 390 | 1280 | — |
| EV-SB-PARTIAL | main-storybook-synthetic | 390 | 1280 | — |
| EV-SB-SHIFT-CANCEL | main-storybook-synthetic | 390,1280 | — | [EV-SB-SHIFT-CANCEL-390](screenshots/EV-SB-SHIFT-CANCEL-390.png) |
| EV-SB-SHIFT-EMPTY | main-storybook-synthetic | — | 390,1280 | — |
| EV-SB-BACKUP-RETRY | main-storybook-synthetic | 1280 | 390 | — |
| EV-SB-NOTICE | main-storybook-synthetic | 390,1280 | — | [EV-SB-NOTICE-390](screenshots/EV-SB-NOTICE-390.png) |
| EV-SB-IMPORT | main-storybook-synthetic | 390,1280 | — | [EV-SB-IMPORT-1280](screenshots/EV-SB-IMPORT-1280.png) |

実際の処理済み行の除外や読み上げ、改竄・権限の運用テストを未確認のまま残す。fixtureの成立しない行は製品の不具合とは判定しない。
