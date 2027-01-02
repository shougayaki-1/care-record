# CareRecord UI system

CareRecord uses MUI v7 with semantic tokens from `src/theme.ts`. New product UI must use the exports from `src/components/ui` when a matching component exists.

## 採用済み Material デザイン（2027-01-02）

第5版の業務導線・情報設計はそのまま維持し、見た目の正本のみを更新する。旧第5版のモックと技術追補に記載された角丸・配色・密度は履歴であり、実装では本ページと `src/theme.ts` を優先する。

`src/theme.ts` の `designTokens` から既存のライトテーマと MUI の CSS 変数を生成します。App Router の nonce 付きキャッシュを保ちます。画面には配置と業務に固有の幅を置きます。

|用途|指定|適用例|
|---|---|---|
|主操作・hover・選択|#2255CC・#1B44A3・#E0E9FD|`primary.main`・`primary.dark`・`background.tint`。選択行には淡い背景と現在位置、選択ナビには丸い背景と文字の強弱、キーボードにはフォーカス枠を併用|
|本文・補助|#202124・#60646D|`text.primary` 1rem・`text.secondary` 0.875rem|
|面・背景・区切り・入力枠|白・#F6F8FC・#DFE3EB・#80868B|`background.paper`・`background.default`・`divider`・OutlinedInputの枠|
|失敗・要対応|#B3261E・#805500|`error.main`・`warning.main`。理由や再試行方法を表示|
|形状|操作ボタン・検索・単行入力・選択ナビは両端半円（capsule: 999px）。表・作業面・構造Paper・全画面ダイアログは0px。独立した操作面・カード16px、複数行入力12px、通常ダイアログ・アカウントメニュー20px、その他ポップオーバー16px|CSS長さを明示し、shapeの倍率に依存しない。カレンダーの日枠は構造面として角なし、操作する予定の角は8px程度|
|PCの下限目安|ボタン40、入力40、単行52、二行58 CSS px|二行の表は `TableRow data-lines="2"`|
|タッチの目安|領域48×48、入力48、操作行56、二行64 CSS px（既存の最低44pxを維持）|`any-pointer: coarse` または hover 不可。拡大時の折返しと WebKit の選択欄も実測|

`PageBody maxWidth={false}` で一覧と関連詳細を並べ、設定や読み物は内容に合わせて幅を制限します。狭幅では一覧に戻る操作と焦点を維持し、画面幅だけでデータを取り直しません。詳細を開く行には明示的なボタンやリンクを置きます。旧URL、オンライン専用の境界、認可、ページング、一括操作対象の解除を保ちます。

### 画面構成

業務目的・次の操作・完了と復帰を先に設計し、画面形式は最後に選ぶ。ペイン数、全幅化、モーダル削減を成果としない。既に使いやすい画面は維持し、具体的な問題だけ修正する。[全体UX改善の業務・受入正本](ui-operation-layout/README.md) を参照。

- ヘッダー・左ナビ・作業面を白でつなぐ。ヘッダー下・ナビ境界のみ細い区切り線を置き、右下の外余白や四辺の囲みを設けない。選択ナビは青いカプセル、hover・無効・選択の色の違いを維持。入れ子カードや派手な影を作らない。
- ページタイトルは18px（1.125rem）・500を基準とし、見出しの意味階層を保つ。サイドバーは16px、カテゴリ14px、行高48pxで適切な余白を設ける。数値指標の文字サイズは別責務とする。
- 記録作成のシフト／利用者／下書き選択は独立した押下面として大きく表示する。履歴の記録カードも独立面とし、比較・一括操作の表や通常一覧は表のまま維持する。
- ヘッダーのメニュー検索は既存のサイドバーと同じ認可済みの項目のみを絞り込む。事業所切替中は表示せず、遷移時は既存の記録ガードと行き先の認可を保持。検索履歴・業務データの検索・外部通信は追加しない。
- 一覧の主情報は本文色、ステータスと補助情報は落ち着いた文字、危険・失敗のみ意味色。表の視認性は淡いヘッダーと細い行の区切りで確保する。
- 既存の単一データ取得、画面の業務目的・セクション・権限・入力検証を維持。見た目を変えるために新規業務機能や API を作らない。

## 業務UX・情報の階層（2027-01-02採用）

Materialの形状は維持し、同じ意味を持つ操作の見え方・配置・導線を統一する。業務処理や認可、保存先をUIの都合で一体化しない。

- ページ見出し → ビュー切替（既存の下線付きタブ表現） → 一覧・操作領域の順。ルート移動は実リンクと `aria-current`、ページ内切替はTabs/Tabとtabpanel。主業務のサイドバー入口を上部で重複常設しない。
- 関連情報はひとつの白い作業面を使い、見出し・余白・薄い区切り線を用いる。属性は項目名と値のグリッド/表。設定は関連項目をまとめ、必要な1〜2列・適切な読み幅で直接編集する。すべての項目を同幅または角丸の操作面にしない。通常の案内・次の操作は青い囲みや左の濃い青の縦棒で装飾せず、見出し・本文・罫線と明確な主操作で示す。選択背景、キーボードのフォーカス枠、実際の警告・エラーの視認性は維持する。
- 前後月/ページ、再読込、編集、ペイン閉鎖など、文脈が明瞭な操作は適切なアイコンを使う。対象を含むアクセシブル名とTooltip、フォーカス・操作領域を維持。承認、差戻し、締め、確定、公開、取消、削除、再計算等は文字と結果・既存の確認を維持する。
- 一覧と詳細は作業幅に応じ並列/直接遷移を使い分け、概要だけの中継、同一対象の再選択、戻り位置の消失を減らす。同一権限と対象・期間を保持し、対象切替時に前の機密情報や未保存編集を残さない。一括選択と詳細選択は別責務。
- 名前や項目は利用者の業務結果が理解できる語を優先。状態の「未取得・取得失敗・0件」を区別し、内部識別情報や運用説明は必要時に表示する。法的・安全上必要な確認、状態情報、厳密な値は削らない。
- 職員／アカウント／ロールのUIは既存の3視点・編集器を共有するがデータ正本と個別権限を分離。勤怠・給与管理と専門設定は隣接し、専門権限だけの利用者の入口を維持。設定や連携はGoogle接続、組織のAI機能利用許可、本人OAuth接続・データ照会許可を区別する。

## Color meaning

- Use white and gray for surfaces and supporting actions. Reserve blue for primary actions and selected states, and red for destructive actions and serious errors.
- Use warning colors only when they communicate a real caution. Do not add purple, green, or orange as decoration; retain the configured palette in color pickers, calendars and official logos. Ordinary roles, employment attributes and workflow states use plain text.
- Do not communicate a state through color alone: include a label, icon, or other visible cue. Keep keyboard focus visible and check contrast in the affected context.

## Conventions

- Use `AppButton` for actions. `primary` is the main action, `secondary` is supporting, and `danger` is destructive. Allow groups and long labels to wrap at narrow widths and at 200% text size.
- Use `AppTextField`, `NumberField`, `DateTimeField`, and `SelectField` for labelled inputs.
- Use `MultiSelectField`, `CheckboxGroupField`, `RadioGroupField`, and `SwitchField` for choices. Each input must have a visible label and error text where validation can fail.
- Use `ConfirmProvider` for two-action confirmations and `AppDialog` for workflows with custom actions.
- Use `PageContainer`, `PageHeader` or `InnerPageHeader`, `SectionCard`, `DataTable`, `EmptyState`, and `StatusChip` for page structure.
- Use theme keys such as `background.default`, `background.subtle`, `background.tint`, `background.danger`, and `divider`; do not add product colors as literals.
- Use `background.aiHighlight` for fields populated by AI extraction.
- Use `UnitAdornment` in `slotProps.input.endAdornment` for suffixes such as `時間` and `円`; preserve their single-line width.
- Show transient operation results in a toast, field validation next to the field, and persistent system state in an alert.
- Use MUI `slotProps` rather than deprecated `InputProps`, `InputLabelProps`, or component-specific `*Props` APIs in new code.

## Page and action patterns

- Top-level authenticated app pages use `InnerPageHeader` unless the page is an unframed list page that already uses `PageHeader`.
- Use `ScrollableActions` for action rows that must remain on one row (such as the record header). Its children keep their width, and overflowing actions remain reachable by scrolling; give the row an accessible name and keyboard focus.
- Record input workflows share `RecordFormHeader` and `RecordFormBody` with the normal record page. Use `RecordFormDialog` for modal workflows; it composes `AppDialog`, the same header actions, mobile full-screen behavior, and an independently scrollable form body.
- AI file selection uses `AiFilePicker` for both single-record reading and batch import, with a labelled keyboard-accessible chooser.
- Use headings, space and dividers with `SectionCard` or `PageSection` on one continuous settings surface.
- Use a filled `AppButton` only for the primary action. Cancel/close/filter actions use `variant="text"` or `variant="outlined"` with `intent="secondary"`. Destructive actions use `intent="danger"` and warning flows use `intent="warning"`.

## Allowed direct MUI usage

Direct MUI composition remains appropriate for layout primitives (`Box`, `Stack`, `Typography`), tables with highly specialized cells, navigation, tabs, icon buttons, and third-party integrations. Hidden native file inputs, FullCalendar styling, React PDF components, and brand-mandated OAuth logos are explicit exceptions.

Every reusable component state is documented in Storybook. Run `npm run storybook` for development or `npm run build-storybook` as a validation gate.

## 記録の非同期操作

通常記録・内勤・AIの処理中表示、二重送信防止、通知、再試行、成功後の状態遷移は [記録の非同期操作](record-async.md) に従う。フォーム構造・アクション配置とフィード更新経路は維持する。

UI・業務導線の変更準備、レビュー、検収と監査改善計画は [UI/UX品質ゲート](ui-quality-gates.md) を参照する。
