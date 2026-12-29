# 共通UIの未検証状態と回帰確認（#752）

06f93bbd で通常の TSX からテスト・Story・定義自体を除き、コンポーネント名と再エクスポート経由の参照を検索した。表はファイル数。確認画面の利用数は useConfirm を呼ぶ通常の TSX に限定する。

| 部品 | 利用先 | 既存確認 | 追加と対象外 |
|---|---|---|---|
| ConfirmProvider | useConfirm の呼び出し元。例は内勤とシフト | InternalWorkDialog の取消、ShiftFormModal の決定と取消、WorkspaceContext の切替中断 | 開始ボタンへ決定後と取消後に復帰。提供記録固有の送信は #742 |
| AiInfoPanel | AiImportButton と ai-import/page の2件 | 表示説明だけの部品。取得・空データ・失敗・成功は利用先の責務 | 「この機能について」「使い方」の読み上げ名、Enter 展開、他の項目への切替。開閉アニメーション完了時に表示領域が1つになるまで待つ |
| MonthField | ShiftMonthActions、OwnScheduleMonthNavigation、統計、内勤の4件 | ShiftMonthActions に無効時、Tab、日付選択ボタンの名前、空の案内 | 必須・空、不正な月、上下限とその外側。実際のOSのカレンダー選択は対象外 |
| PageSkeletons | app 配下30件。履歴、内勤、名簿のページ・loading など | 履歴・内勤の取得失敗と再読後の空表示 | 既存の2経路に事業所の読込待ちを追加し、読み込み中の名前・busy・完了後の消失と失敗遷移を確認。全30画面で実行したものではない |

- npm run test:unit -- src/app/app/history/readFailures.test.tsx で2件成功。
- npm run test:ui -- InteractionCoverage で Chromium の既定PC幅と360pxの2件成功。初回は項目切替中に2領域が重なったため、遷移後の最終状態を検証するよう変更。読み上げソフトの実機試験は未実施。
