# CareRecord UI system

CareRecord uses MUI v7 with semantic tokens from `src/theme.ts`. New product UI must use the exports from `src/components/ui` when a matching component exists.

## Color meaning

- Use white and gray for surfaces and supporting actions. Reserve blue for primary actions and selected states, and red for destructive actions and serious errors.
- Use warning colors only when they communicate a real caution. Do not add purple, green, or orange as decoration; preserve business-required role colors, calendar event colors, and official brand colors.
- Do not communicate a state through color alone: include a label, icon, or other visible cue. Keep keyboard focus visible and check contrast in the affected context.

## Conventions

- Use `AppButton` for actions. `primary` is the main action, `secondary` is supporting, and `danger` is destructive. Button labels stay on one line through the shared theme; let the parent wrap whole buttons or scroll instead of wrapping label text.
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
- Repeated settings sections should use `SectionCard` or the same outlined Paper styling from `SectionCard`; avoid one-off shadows and large corner radii in operational UI.
- Save/create/export actions use the default `AppButton` intent. Cancel/close/filter actions use `variant="text"` or `variant="outlined"` with `intent="secondary"`. Destructive actions use `intent="danger"` and warning flows use `intent="warning"`.

## Allowed direct MUI usage

Direct MUI composition remains appropriate for layout primitives (`Box`, `Stack`, `Typography`), tables with highly specialized cells, navigation, tabs, icon buttons, and third-party integrations. Hidden native file inputs, FullCalendar styling, React PDF components, and brand-mandated OAuth logos are explicit exceptions.

Every reusable component state is documented in Storybook. Run `npm run storybook` for development or `npm run build-storybook` as a validation gate.

## 記録の非同期操作

通常記録・内勤・AIの処理中表示、二重送信防止、通知、再試行、成功後の状態遷移は [記録の非同期操作](record-async.md) に従う。フォーム構造・アクション配置とフィード更新経路は維持する。

UI・業務導線の変更準備、レビュー、検収と監査改善計画は [UI/UX品質ゲート](ui-quality-gates.md) を参照する。
