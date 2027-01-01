# CareRecord UI system

CareRecord uses MUI v7 with semantic tokens from `src/theme.ts`. New product UI must use the exports from `src/components/ui` when a matching component exists.

## 第5版の基準

`src/theme.ts` の `designTokens` から既存のライトテーマと MUI の CSS 変数を生成します。App Router の nonce 付きキャッシュを保ちます。画面には配置と業務に固有の幅を置きます。

|用途|指定|適用例|
|---|---|---|
|主操作・hover・選択|#2255CC・#1B44A3・#E8EEFC|`primary.main`・`primary.dark`・`background.tint`。選択行には線と現在位置、キーボードにはフォーカス枠を併用|
|本文・補助|#202124・#5F6368|`text.primary` 1rem・`text.secondary` 0.875rem|
|面・背景・区切り・入力枠|白・#F6F7F9・#DADCE0・#80868B|`background.paper`・`background.default`・`divider`・OutlinedInputの枠|
|失敗・要対応|#B3261E・#805500|`error.main`・`warning.main`。理由や再試行方法を表示|
|角丸|ボタンと行4、入力6、独立カード8、ダイアログ12 CSS px|共通部品の既定値を使用|
|PCの下限目安|ボタン36、入力40、単行40、二行56 CSS px|二行の表は `TableRow data-lines="2"`|
|タッチの下限目安|領域44×44、入力44、操作行48、二行64 CSS px|`any-pointer: coarse` または hover 不可。拡大時の折返しと WebKit の選択欄も実測|

`PageBody maxWidth={false}` で一覧と関連詳細を並べ、設定や読み物は内容に合わせて幅を制限します。狭幅では一覧に戻る操作と焦点を維持し、画面幅だけでデータを取り直しません。詳細を開く行には明示的なボタンやリンクを置きます。旧URL、オンライン専用の境界、認可、ページング、一括操作対象の解除を保ちます。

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
