# 処理完了と戻り先

| 起点 | 現行の終わり | 推奨 |
|---|---|---|
| 帳票から詳細承認・差戻し | 確認、更新、同じ事業所の再取得通知、固定の帳票一覧 | 同じタブ/フィルタへ、条件外になった行には処理完了ラベルと次対象 |
| シフト・統計・MCP・通知から同じ詳細 | 同じ固定帳票一覧。戻る操作だけはブラウザ依存 | 元の業務を明示、直接URLは安全な既定。通知は業務成功/既読を別扱い |
| 提供記録の通常送信 | 作成入口へ固定。下書き・保存失敗は画面内 | 同じ送信確認の後に元の入口を継続できるようにする |
| 管理一括 | 同一画面、verifySelectedとスコープ破棄、行を再取得し選択解除 | 次の未処理、完了件数、消えた行の最寄りの行へfocus。自動承認なし |
| MCP候補 | 確認と結果は詳細内、一覧とホームのリンクが混在 | 起点別に候補自身へ原本から戻る。直接候補は許可された一覧を既定 |
| バックアップの詳細 | 同一モーダル、世代切替で旧詳細を破棄 | 狭幅に詳細操作を付け、閉じると行または結果見出しへ |

**異常を成功として扱わない。** cancelは0書込。Action受領不明は最新状態を照会して確実に区別した後に、明示確認だけ再開。セッション失効は安全に抜ける。戻り先やフィルタから業務データを推測せず、[安全設計](security-considerations.md)を適用する。

| ID | 遷移元 | 遷移先 | 操作 | 現行の復帰 | 完了 | 失敗 |
| --- | --- | --- | --- | --- | --- | --- |
| WT-002 | WR-AUTH | WR-FORGOT | パスワードを忘れた | AUTH | — | メール送信後に案内 |
| WT-003 | WR-FORGOT | WR-RECOVERY | 回復メールのリンク | none | — | リンク不正/期限は安全な画面 |
| WT-004 | WR-RECOVERY | WR-RESET | 回復メール確認 | AUTH | — | 期限切れ・別セッション |
| WT-005 | WR-RESET | WR-AUTH | 新パスワード保存後 | AUTH | — | エラー画面から再試行 |
| WT-006 | WR-APP | WR-REC | 所属が正常 | none | — | 所属なしはsetup・失効は認証入口 |
| WT-007 | WR-APP | WR-SETUP | 未所属と確定 | APP | — | 通信不明と未所属を分ける |
| WT-008 | WR-APP | WR-AUTH | セッション失効 | AUTH | — | 再ログインで権限再計算 |
| WT-009 | WR-JOIN | WR-SETUP | 有効な招待を今のセッションで開く | SETUP | — | 招待の不正・期限を保留 |
| WT-010 | WR-SETUP | WR-APP | セットアップの完了・続行 | APP | workspace再探索 | 失敗時は同じ案内 |
| WT-011 | WR-SHELL | WR-APP | 事業所の切替 | APP | サーバ側選択後に全体再構成 | 切替失敗は既存範囲、復帰テスト未確認 |
| WT-012 | WR-REC | WR-REC-FORM | 利用者／シフト／下書きから開く | history | 未確定draftKeyをURL発行 | 読込失敗はフォーム再試行 |
| WT-013 | WR-HISTORY | WR-REC-FORM | 過去の記録を確認 | history | 供給済みdetail URLへ | 移動不可は抑止 |
| WT-014 | WR-REPORTS | WR-REC-FORM | 管理者の帳票一覧から詳細 | history or REPORTS | draftKey付きでオープン | 詳細で読込再試行 |
| WT-015 | WR-EXPORT | WR-REC-FORM | 帳票出力ビューから詳細 | history or REPORTS | draftKey付きでオープン | 同上 |
| WT-016 | WR-SHIFTS | WR-REC-FORM | 管理シフトの区間から記録作成 | history or REC | shiftId/区間指定 | 利用者未選択なら遷移しない |
| WT-017 | WR-MY-SHIFTS | WR-REC-FORM | 自分のシフトから記録 | history or REC | 取消シフトには進まない | 取消・権限に従う |
| WT-018 | WR-MY-SHIFTS | WR-REPORTS | シフトに紐づく提供記録を参照 | history | shiftIdで絞込 | 確定済みかは帳票側 |
| WT-019 | WR-REC-FORM | WR-REC-FORM | 下書き／確認済みの変更保存 | self | 初回だけ報告ID付きURLに置換、通知とdirty解除 | 版競合・失敗は入力保持 |
| WT-020 | WR-REC-FORM | WR-REC | 記録を送信 | REC | 確認→保存→作成入口 | 失敗時はフォームと入力保持 |
| WT-021 | WR-REC-FORM | WR-REPORTS | 詳細の承認 | REPORTS | 確認/確定/通知/固定一覧 | 失敗は詳細・汎用再試行 |
| WT-022 | WR-REC-FORM | WR-REPORTS | 承認済みを差し戻す | REPORTS | 確認/確定/通知/固定一覧 | 失敗は詳細・汎用再試行 |
| WT-023 | WR-REC-FORM | WR-BROWSER | 詳細を閉じる／破棄 | history | 未保存時は確認して保持/破棄/下書き | 直接URLで業務用fallbackなし |
| WT-024 | WR-REC-FORM | WR-REC-FORM | 版競合／保存失敗 | self | トーストで再読み込み・差分確認を示す | 比較表示・新旧選択の直接経路を確認できず |
| WT-025 | WR-BROWSER | WR-HISTORY | 元が自分の履歴でBack | HISTORY | 情報を再取得 | コンポーネント再マウント時保持の契約なし |
| WT-026 | WR-REPORTS | WR-REPORTS | 月・状態・絞込変更 | self | URL canonical/URL優先/ユーザ組織別設定 | query要件外・失効は適用しない |
| WT-027 | WR-REPORTS | WR-REPORTS | 複数の承認・差戻し・削除 | self | 選択版再照会・確認・再取得・選択解除 | 失敗時は同じ画面、失効は再ログイン |
| WT-028 | WR-REPORTS | WR-AI | AI由来の承認待ちへの確認 | history | AI別画面 | 未取得と0は別扱い |
| WT-029 | WR-REPORTS | WR-DELETE-REQUEST | 削除申請へ | history | 専用一覧 | 再試行/再ログイン |
| WT-030 | WR-DELETE-REQUEST | WR-REC-FORM | 削除申請から原本を確認 | history or REPORTS | draftKeyつき詳細 | 対象不明なら詳細不可 |
| WT-031 | WR-DELETE-REQUEST | WR-DELETE-REQUEST | 承認／却下 | self | 確認と一覧再取得 | エラー時残留、同時確定はserver結果で判断 |
| WT-032 | WR-REPORTS | WR-CORRECT-LIST | 保存した訂正案の一覧 | APP or history | — | 失敗時は独立再取得 |
| WT-033 | WR-CORRECT-LIST | WR-CORRECT | 訂正案の差分確認 | CORRECT-LIST or APP | 詳細に対象版を表示 | 版が違えば確認不可 |
| WT-034 | WR-CORRECT | WR-CORRECT-LIST | 保存した訂正案を確認 | CORRECT-LIST | 一覧再読込、次候補自動遷移なし | キャンセルと差分の復帰別 |
| WT-035 | WR-CORRECT | WR-APP | 戻ると表示されたリンク | APP | 業務外地点へ | 開き方で戻り先を分けない |
| WT-036 | WR-TRANSITION | WR-REC-FORM | MCP承認候補から原本記録 | history or REPORTS | reportId付き、事前draftKeyなし | 直接/戻る履歴は実ルート未確認 |
| WT-037 | WR-TRANSITION-BATCH | WR-REC-FORM | MCP一括候補から1記録 | history or REPORTS | 一括対象1件の原本を開く | 版競合時は確定不可 |
| WT-038 | WR-IMPORT | WR-BROWSER | 取込途中で閉じる | history | 未保存時の確認、閉じる | 直接入場時のfallbackなし |
| WT-039 | WR-IMPORT | WR-IMPORT | ファイル→修正→選択保存 | self | 行別結果、成功済みは再送しない | 部分失敗を保持、組織変更時隔離 |
| WT-040 | WR-AI | WR-AI | 記録確認と意思決定 | self | 再取得/行更新、次の対象の自動選択なし | 保存失敗は入力保持、失効は再ログイン |
| WT-041 | WR-SHIFTS | WR-SHIFTS | 登録・変更・取消 | self | カレンダー内でモーダル→再取得 | 取得失敗は別表示、未保存フラグ範囲は未確認 |
| WT-042 | WR-SHIFTS | WR-SETTINGS | 勤務・記録ルールを開く | history | rulesタブに直接 | 権限不一致は案内 |
| WT-043 | WR-SHIFTS | WR-MY-SHIFTS | 全員表示権限なし | MY-SHIFTS | 自己範囲へ | 未許可管理の表示なし |
| WT-044 | WR-SHIFT-CREATE | WR-APP | 候補を確認後に「戻る」 | APP | 確認Actionは候補画面内、戻るはホーム | 失効・変更は保留 |
| WT-045 | WR-SHIFT-UPDATE | WR-APP | 変更候補後に「戻る」 | APP | 同候補内で結果 | 競合は停止 |
| WT-046 | WR-SHIFT-CANCEL | WR-APP | 取消候補後に「戻る」 | APP | 同候補内で結果 | 競合は停止 |
| WT-047 | WR-SHIFT-BATCH | WR-APP | 一括変更候補後に「戻る」 | APP | 複数候補確認、戻るは固定 | 部分処理/再確認の路は別受入 |
| WT-051 | WR-STATS | WR-REC-FORM | 差異から提供記録を確認／作成 | history | 提供記録の識別条件へ | 比較モード・対象無しは経路なし |
| WT-052 | WR-STATS | WR-STATS | 統計取得エラー後の再試行 | self | 取得中はコントロール非表示、成功後戻る | 月変更しながら回復不可、失効は再ログイン |
| WT-053 | WR-CLIENTS | WR-CLIENT | 既存利用者の詳細を開く | history | 編集対象を取得 | 権限・削除と不明は区別 |
| WT-054 | WR-CLIENTS | WR-CLIENT | 作成後の初期設定 | history | setup=1でガイド表示 | 送信失敗は一覧側 |
| WT-055 | WR-CLIENT | WR-BROWSER | 利用者設定の矢印 | history | 履歴は業務コンテキストではない | 直接URLでは業務的復帰なし |
| WT-056 | WR-CLIENT | WR-CLIENT | 初期設定の完了 | self | setupパラメータを外す | 同期済み版は別 |
| WT-057 | WR-SETTINGS | WR-SETTINGS | 設定タブを切替 | self | URL tab維持・scroll false | 許可タブに限定 |
| WT-058 | WR-ACCOUNTS | WR-ACCOUNTS | 管理者指定の確認・再認証 | self | sessionStorage actor/org/target一致後のみ再開 | 不一致・失効で古候補なし |
| WT-059 | WR-ROLES | WR-ROLES | 既存ロールの変更 | self | 画面内通知／再取得 | 基盤の実ロール確認なし |
| WT-060 | WR-PROFILE | WR-AUTH | アドレス変更後のセッション処理 | AUTH | 認証入口へ安全遷移 | 対象ロール適用は実環境未検証 |
| WT-061 | WR-EXPORT | WR-SETTINGS | 帳票出力先の設定 | history | googleタブの直接表示 | 権限不十分なら表示しない |
| WT-062 | WR-SHELL | WR-NOTICES | 通知を開く | self | 同一画面ポップオーバー | 失効時は開き先を保留 |
| WT-063 | WR-NOTICES | WR-EXACT-NOTICE-TARGET | 通知から業務へ | history | 既読後リンク・必要時所属再読込 | 所属/権限失敗は画面内エラー |
| WT-064 | WR-EXACT-NOTICE-TARGET | WR-BROWSER | 通知への復帰 | history | 既読化済み、同じ通知を開く動線なし | 通知一覧は元状態と限らない |
| WT-065 | WR-BACKUP | WR-BACKUP | 選択したバックアップ記録の詳細 | self | モーダルで開閉 | 狭幅keyboard再現済#531 |
| WT-066 | WR-LOGS | WR-LOGS | 期間・並び替え・CSV | self | 別ログへ切替、詳細の独立全画面なし | 読み取り失敗・期間保存を別扱い |
| WT-067 | WR-INTERNAL | WR-INTERNAL | 内勤記録の追加・修正 | self | 同一覧上で再取得 | 決済や正式給与とは無関係 |
| WT-068 | WR-ERROR | WR-BROWSER | エラー画面から再試行 | self | React境界reset | 対象データの再検証は個別入口 |
| WT-069 | WR-OFFLINE | WR-BROWSER | 手動再読込時のSW/チャンク清掃 | original URL | 登録とキャッシュの清掃。自動reloadや業務データ復元は実装していない | 通信不安定で未承認の自動再送なし |
| WT-070 | WR-D-SELF | WR-D-FRESH | 本人月と根拠版確認の別入口 | unverified | — | 非公開候補・稼働扱いしない |
| WT-071 | WR-D-CORRECTION | WR-D-REVIEW | 申請を見る→審査画面（別候補の提案構造） | unverified | — | #513を個人画面に接続した実動線未確認 |
| WT-072 | WR-D-PAYROLL | WR-G-CLOSE | 試算から締め版を確認 | unverified | — | 業務接続未成立、現行エッジから除外 |
| WT-073 | WR-REC-FORM | WR-BROWSER | 詳細で削除を確認 | history | 承認済みは拒否。成功後は履歴へ | 削除失敗は画面維持 |
| WT-074 | WR-STATS | WR-SHIFTS | 差異の元シフトを確認 | history | シフトを読む | 所属なし・対象なしは保留 |
| WT-075 | WR-SETTINGS | WR-EXTERNAL-AUTH | 連携・再認証 | callback | 確認済の連携入口へ | 誤った外部へ自動復帰しない |
| WT-076 | WR-AUTH | WR-EXTERNAL-AUTH |  Google・Microsoftログイン | callback | — | 本人が認証 |
| WT-077 | WR-CONSENT | WR-EXTERNAL-AUTH | 明示許可／拒否 | provider | 登録コールバックへ、拒否可 | 不明なstate/redirectで手動復帰 |
| WT-078 | WR-SHELL | WR-REC | 記録を作成 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-079 | WR-SHELL | WR-IMPORT | AI一括取込 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-080 | WR-SHELL | WR-INTERNAL | 内勤を記録 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-081 | WR-SHELL | WR-HISTORY | 自分の履歴 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-082 | WR-SHELL | WR-CORRECT-LIST | 保存した訂正案 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-083 | WR-SHELL | WR-MY-SHIFTS | 自分のシフト | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-084 | WR-SHELL | WR-SHIFTS | シフト管理 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-085 | WR-SHELL | WR-REPORTS | 全件表示 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-086 | WR-SHELL | WR-REPORTS | 未承認・差戻し | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-087 | WR-SHELL | WR-AI | AI送信・要確認 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-088 | WR-SHELL | WR-REPORTS | 今月の記録 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-089 | WR-SHELL | WR-EXPORT | 帳票・出力 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-090 | WR-SHELL | WR-SETTINGS | 事業所設定 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-091 | WR-SHELL | WR-CLIENTS | 利用者管理 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-092 | WR-SHELL | WR-STAFF | スタッフ(名簿)管理 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-093 | WR-SHELL | WR-ACCOUNTS | アカウント・権限管理 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-094 | WR-SHELL | WR-STATS | 統計・予実管理 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-095 | WR-SHELL | WR-LOGS | ログ | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
| WT-096 | WR-SHELL | WR-BACKUP | バックアップ閲覧 | history | — | リンク表示条件は認可ではない。route側を独立に確認 |
