# UI統一の許容例外

次の領域は外部仕様または描画エンジン固有のため、共通UIコンポーネントではなく共有トークン相当の定数だけを利用します。

- `src/components/pdf`: React PDF固有のStyleSheetと印刷色。
- `src/components/shifts/ShiftCalendarViewer.tsx`と`src/utils/shiftHelper.ts`: FullCalendarへ渡すCSS変数・イベント色。
- OAuthのGoogle・Microsoftロゴ: 各ブランド公式色。
- `src/app/layout.tsx`のmetadata themeColor: HTMLメタデータへ渡す静的ブランド色。
- 画像アップロード用の非表示native input。
- Issue #29の復旧画面・ログアウトフォーム: Provider/MUIや通常の認証初期化が失敗しても操作できるnative HTML。色はブラウザのシステム色（Canvas / CanvasText / LinkText）を使い、通常画面のUI変更には適用しない。
- `src/components/manual`: 操作説明用の赤い注釈、疑似スクリーンショット、手順強調のための装飾色。ただし、実アプリ画面に戻す共通UIは`docs/ui-system.md`のルールに従います。
- ロール色プリセット: 利用者が選ぶ分類色として、テーマカラーではなくプリセット値を保持します。
- `supabase/functions/_shared/mcp-approval-queue-app.ts`: MCPホストの隔離HTMLリソースではNext.js/MUIを読み込まない。標準のホストセマンティック色を優先し、未提供の場合は `src/theme.ts` の既存ライトトークン相当値を使用する。独立した製品テーマや外部CSSを追加せず、トークン変更時はこの限定フォールバックも照合する。

- 取り消し可能な選択チップは選択内容と解除操作を同時に示す。通常の所属・権限・承認の表示は状態名を使う。
- 統計グラフとシフトの識別色には系列名・数値や種別・日時を添える。ロール色プリセットは設定値を選ぶ箇所に限る。

画面固有のDialog、Button、Field、Tableを新規追加する場合は、`src/components/ui`のセマンティックコンポーネントを優先します。
