# デザインシステム監査

## 既存資産を使って改善する

MUI＋テーマ＋画面の共有部品を維持する方針。テーマは青を主要操作・選択、ニュートラルを支持・面、赤を破壊的操作に用います。警告と成功にはラベルも併用し、意味のない色を増やさない。白・灰面、境界線、8pxのcontrol/card/chip、28pxのdialog、浮上用影からなる設計です。見出しは太さと字間を制御し、実日本語書体はOSとブラウザフォールバックに依存します。ボタン最小高36px、入力最小高40px、主ナビ48px。これらは全要素の押下可能範囲の測定値ではありません。

[共通UI規約](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/docs/ui-system.md) と [許容例外](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/docs/ui-exceptions.md) を優先。PDF、FullCalendar、認証ロゴ、Provider不要の復旧HTML、許可されたロール色は一律置換しません。変更するとしたら既存のTab/Drawer/Dialog/focusを維持して、名付けと操作一貫性を整えることから始めます。

**部品の扱い**: 29件。分類は再利用または拡張が中心です。廃止候補は狭幅でのクリック専用行操作、独自ヘッダー、利用者語に翻訳されていない重複した状態表示であり、DataTableやエラー境界自体の廃止ではありません。

| 部品ID | 既存部品 | 現状 | 判断 | 方針 |
| --- | --- | --- | --- | --- |
| C-THEME | Theme / designTokens | 色、タイポグラフィ、角丸、フォーカス、境界線 | 拡張 | 文字/アイコン/非活性の組み合わせの対照表を作り、pxの直接指定や特例を例外一覧と照合。派手な新色を先に足さない。 |
| C-SHELL | AppLayout / NavDrawer | 事業所、通知、権限で見える項目、常設PC／一時ドロワー | 拡張 | ネイティブ開閉、現在地、スキップリンク候補。同一の権限とメニュー集合を維持。 |
| C-AUTH | AuthForm | ログイン／新規、連携、認証用autocomplete | 再利用 | 認証方式・登録・回復の読み順を保つ。既定UIのみ、認証成功は未検証。 |
| C-RECOVERY | PasswordRecoveryForm | 申請と再設定のフォーム | 再利用 | 送信確認・無効リンクと再取得。実メール送信なし。 |
| C-ERROR | RecoveryError / native recovery | Provider障害時も依存の少ない画面 | 拡張 | デザインの例外とnative復旧は廃止しない。繋がらない場合の最初の行動だけ整える。 |
| C-BTN | AppButton | primary/secondary/danger、処理中 | 再利用 | 一行表示を保ち親で折返し、補助CTAを並べすぎない。記録のボタン数を維持。 |
| C-DIALOG | AppDialog / ConfirmProvider | 操作の種類と対照表示、モバイル | 拡張 | タイトル、処理中、Enter/ESC/フォーカス帰還を業務Storyで検査。警告で承認を弱めない。 |
| C-TABLE | DataTable | 空・読み込み・表、カード代替 | 拡張 | PC/モバイル両方で名前付き詳細操作を保証。クリックのみの分岐を廃止候補に。 |
| C-RECORDS | RecordListTable | 状態・選択・日時・行操作、モバイルカード | 拡張 | 選択名前・日付理由・空状態の通知の標準化に限定。実用のtable/cardsは維持。 |
| C-META | RecordMetaForm | 担当者・時刻・移動・サービス情報 | 再利用 | 同名IDとキーボードの既存対照を保ち、新しい必須欄を増やさない。 |
| C-FORM | RecordFormHeader / RecordFormBody / ScrollableActions | 提供記録・取込の配置と検査 | 拡張 | 原因と該当箇所、長い操作群の反復テスト。旧ワークフローを保つ。 |
| C-FEED | RecordFeedCard | 種別と実時刻のフィード | 再利用 | AI送り/内勤/通常を見分けて一つの流れに保つ。 |
| C-DYNAMIC | DynamicFormField | ラベル・エラー・選択項目 | 拡張 | 補助テキストと関連IDの結合、回復用フォーカス。 |
| C-FIELDS | AppTextField / DateTimeField / NumberField / SelectField | 共通ラベルとヒント | 再利用 | 新しい実装は共通部品への移行を基本とし、ブランドやPDFを例外。 |
| C-SELECTION | SelectionFields | チェック・ラジオ・switch | 再利用 | 色だけの有効状態を作らず、長いラベルを折り返す。 |
| C-MONTH | MonthField | 対象月を選択 | 再利用 | 日本時間の対象期間を表記し、ネットワークエラーで残すこと。 |
| C-LAYOUT | PageLayout / PageHeader / InnerPageHeader / SectionCard | ページタイトルと表面の階層 | 拡張 | 独自ヘッダーの重複を段階的に除去。目的・主要CTA・状態に視線を誘導。 |
| C-STATUS | StatusChip / EmptyState | 色と名前で状態を表す | 拡張 | 処理中・保留・権限外・未評価を文字とアイコンでも区別。現行型に推論で追加しない。 |
| C-SKELETON | PageSkeletons | ページ種別ごとの読み込み | 再利用 | aria-busy と完了時の通知。初回ロードと再取得を区別。 |
| C-TOAST | ToastProvider | 短時間の成功・情報通知 | 拡張 | 永続のエラーを通知だけにしない。live regionの重複発話を避ける。 |
| C-NOTIFY | NotificationsPopover / NotificationsController | 通知の種別・未読・遷移状態 | 拡張 | 未読数と対象説明。リンク不可の案内は安全な範囲の一覧のみ。 |
| C-FILE | AiFilePicker | キーボード可のファイル選択 | 再利用 | 既存入力保全。処理中をファイルごとに明示。 |
| C-IMPORT | AiImportReviewTable | 成功/候補なし/部分失敗 | 拡張 | 再試行対象が見える。既に確定した対象の自動重複を禁止。 |
| C-ROLE | RolePermissionsMatrix | 権限・範囲・所有者限定の操作 | 拡張 | 選択可否と理由は文言で。情報を足すために認可範囲を広げない。 |
| C-ACCOUNTS | AccountList | 招待・所属・役割の一覧 | 再利用 | 空と読込のモデルは同一UIに揃える。 |
| C-SHIFTS | ShiftMonthActions / ShiftMonthDialogs | 対象月の操作群、事前結果と取消 | 拡張 | 画面幅/折返し。メニューに隠すのは補助操作のみ。危険操作の見分けを維持。 |
| C-SHIFT-STATUS | ShiftFetchStatus | 予定取得中・失敗・再試行 | 再利用 | 本人予定も既存文言の明確な状態切替へ。 |
| C-COMPARE | AttendanceBoundaryComparison | 比較専用の時間指標・区間表 | 拡張 | 上段に本題、別段に詳細・参照用語、数字と判定境界は維持。 |
| C-NEXTSTEP | 解決案内（仮称、実装なし） | 保留の理由、次の確認先、再試行、許可された行動 | 新規候補 | 既存Alert/AppButton/リンクを構成。理由の型と権限確認をほどかず、見せられる表示だけにする。 |

### 構成図

```mermaid
flowchart TD
  A["src/theme.ts — 色・文字・枠・影"] --> B["共通UI — Button・Field・Dialog"]
  A --> C["構造 — Header・Layout・Status"]
  B --> D["記録、帳票、シフト、設定"]
  C --> D
  B --> E["拡張提案: 保留と安全な次の確認先"]
  D --> F["Storybook — 正常/空/待機/失敗"]
```

### 新しいUIに追加する受入

- 同じ業務状態は同じ言葉。適用対象・行為・結果が分かるラベルを先にし、内部のRPC、版識別子、型名をそのまま出さない。
- 時刻は日本時間、時間量は単位付き。値と単位、差と元値、実績と予定、参考と正式、未確定と0を離しすぎない。
- 長い日付・氏名・取消・未解決の状態でも読める。情報を削らず、開く頻度の低い根拠を詳細にする。通常提供記録の入力や保存手順は増やさない。
- Storybook 44ファイル、索引 166 状態の存在は、実運用全体・WCAG適合を意味しません。共通の欠落を新しいStoryから固定します。
