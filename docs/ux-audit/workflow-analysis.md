# 業務フロー分析

アプリの「どの画面があるか」ではなく、「誰がどう完了を認識し、途中で失敗したら何をするか」で照合しました。業務ロールは用途であり、実稼働の権限を確認した記録ではありません。待機や失敗の分岐がある限り完了に丸めません。統計とバックアップの一部は合成で再現しましたが、下記フロー全体の認証付きE2Eは未実施です。

```mermaid
flowchart LR
  A["対象・期間を選ぶ"] --> B["入力又は根拠を確認"]
  B --> C["保存／審査を明示して一度実行"]
  C --> D{"結果を確認できたか"}
  D -->|"成功"| E["同じ対象・版の記録を確認"]
  D -->|"根拠・通信・権限に問題"| F["状態と次の安全な確認先"]
  F -->|"最新範囲を確認後のみ"| B
```

## W-01 認証・所属・復旧
- 誰: 未認証・ログイン済み
- 通常の順: [S-AUTH](screens/S-AUTH.md) → [S-APP](screens/S-APP.md) → [S-REC](screens/S-REC.md)
- 例外経路: S-AUTH → S-FORGOT → S-RESET → S-AUTH／S-APP → S-SETUP → S-APP／S-APP → S-RECOVERY → S-AUTH
- 先に見る情報: 認証先、所属名と接続状態
- 完了: 本人の事業所が確定したこと。招待を受諾するまで業務画面を出さない。
- 自力復旧と禁止事項: 失効と不通を分ける。復旧で実データや認証情報をログに出さない。
- 根拠: [F-03](findings.md#f-03)、[F-18](findings.md#f-18)。フローは静的に整理し、上記すべての遷移を実行したという意味ではありません。

## W-02 提供記録を作成・送信
- 誰: 職員
- 通常の順: [S-REC](screens/S-REC.md) → [S-REC-FORM](screens/S-REC-FORM.md) → [S-HISTORY](screens/S-HISTORY.md)
- 例外経路: S-REC-FORM → S-REC-FORM／S-REC → S-MY-SHIFTS → S-REC-FORM
- 先に見る情報: 対象利用者・担当IDの区別、区間、状態、AI出典、必須欄
- 完了: 送信・下書きのどちらになったかを他の記録と取り違えない。
- 自力復旧と禁止事項: 入力不足は該当位置へ。出典未確認を照合し、通常記録の必須とステップを増やさない。
- 根拠: [F-07](findings.md#f-07)、[F-09](findings.md#f-09)。フローは静的に整理し、上記すべての遷移を実行したという意味ではありません。

## W-03 記録を確認して承認・差戻し
- 誰: 確認・審査担当
- 通常の順: [S-REPORTS](screens/S-REPORTS.md) → [S-REC-FORM](screens/S-REC-FORM.md) → [S-REPORTS](screens/S-REPORTS.md)
- 例外経路: S-REPORTS → S-AI → S-REC-FORM／S-REPORTS → S-DELETE-REQUEST／S-CORRECT-LIST → S-CORRECT → S-REC-FORM
- 先に見る情報: 事業所、対象・未承認件数、現行版、AI出典
- 完了: 対象・承認状態と適用版の一致。差戻し後の見え方と履歴。
- 自力復旧と禁止事項: 不明・競合を承認可にしない。再取得・原本照合への業務導線。
- 根拠: [F-03](findings.md#f-03)、[F-07](findings.md#f-07)、[F-08](findings.md#f-08)、[F-09](findings.md#f-09)。フローは静的に整理し、上記すべての遷移を実行したという意味ではありません。

## W-04 内勤登録と結果の追跡
- 誰: 職員・確認・審査担当
- 通常の順: [S-INTERNAL](screens/S-INTERNAL.md) → [S-HISTORY](screens/S-HISTORY.md)
- 例外経路: S-INTERNAL → S-INTERNAL
- 先に見る情報: 対象月、種別、本人の記録、応答状態
- 完了: 保存した結果を同じ利用者記録と誤認せず自分の履歴で確認。
- 自力復旧と禁止事項: 応答不明と失敗を区別、一回の記録を手動で重ねない。
- 根拠: [F-08](findings.md#f-08)、[F-18](findings.md#f-18)。フローは静的に整理し、上記すべての遷移を実行したという意味ではありません。

## W-05 紙の記録をAI一括取込
- 誰: 職員・確認・審査担当
- 通常の順: [S-IMPORT](screens/S-IMPORT.md) → [S-AI](screens/S-AI.md) → [S-REC-FORM](screens/S-REC-FORM.md) → [S-REPORTS](screens/S-REPORTS.md)
- 例外経路: S-IMPORT → S-IMPORT／S-IMPORT → S-NOTICES → S-AI
- 先に見る情報: ファイル、関連候補、処理済/未処理、対象行
- 完了: 全件成功と一部失敗、未確認を識別して必要な対象のみ処理。
- 自力復旧と禁止事項: 結果不明は再処理を強制しない。対象を照合し、同名の根拠を減らさない。
- 根拠: [F-08](findings.md#f-08)、[F-09](findings.md#f-09)、[F-11](findings.md#f-11)。フローは静的に整理し、上記すべての遷移を実行したという意味ではありません。

## W-06 本人予定の確認と記録
- 誰: 職員
- 通常の順: [S-MY-SHIFTS](screens/S-MY-SHIFTS.md) → [S-REC-FORM](screens/S-REC-FORM.md) → [S-HISTORY](screens/S-HISTORY.md)
- 例外経路: S-MY-SHIFTS → S-MY-SHIFTS
- 先に見る情報: 対象月、取消、担当と実績の区別
- 完了: 現時点の予定を確認し、許された場合だけ記録を開く。
- 自力復旧と禁止事項: 予定が取得できない場合は0件扱いにせず、表示中の版を混ぜない。
- 根拠: [F-10](findings.md#f-10)、[F-13](findings.md#f-13)。フローは静的に整理し、上記すべての遷移を実行したという意味ではありません。

## W-07 シフトの作成・月変更・MCP確定
- 誰: シフト管理担当
- 通常の順: [S-SHIFTS](screens/S-SHIFTS.md) → [S-SHIFT-UPDATE](screens/S-SHIFT-UPDATE.md) → [S-SHIFTS](screens/S-SHIFTS.md)
- 例外経路: S-SHIFT-CREATE → S-SHIFTS／S-SHIFT-BATCH → S-SHIFTS／S-SHIFT-CANCEL → S-SHIFTS
- 先に見る情報: 対象月・担当範囲・時刻・重複、実施対象の識別
- 完了: 変更前後・対象者と成功/不明・Google同期別結果。
- 自力復旧と禁止事項: 競合・部分結果・外部同期を「完了」に丸めない。新たな送信や権限を増やさない。
- 根拠: [F-10](findings.md#f-10)、[F-11](findings.md#f-11)。フローは静的に整理し、上記すべての遷移を実行したという意味ではありません。

## W-08 帳票・出力と統計
- 誰: 確認・審査担当・事業所管理担当
- 通常の順: [S-REPORTS](screens/S-REPORTS.md) → [S-EXPORT](screens/S-EXPORT.md) → [S-STATS](screens/S-STATS.md)
- 例外経路: S-STATS → S-STATS／S-EXPORT → S-SETTINGS
- 先に見る情報: 月、利用者や集計軸、選択対象、取得状態
- 完了: 現在の選択範囲の出力だけを取得。画面と出力契約維持。
- 自力復旧と禁止事項: 旧データのCSVなし、取得再試行と変更の両方、時刻境界や版を推測しない。
- 根拠: [F-01](findings.md#f-01)、[F-05](findings.md#f-05)、[F-06](findings.md#f-06)、[F-07](findings.md#f-07)。フローは静的に整理し、上記すべての遷移を実行したという意味ではありません。

## W-09 組織・名簿・権限の管理
- 誰: 所有者・事業所管理担当
- 通常の順: [S-ACCOUNTS](screens/S-ACCOUNTS.md) → [S-ROLES](screens/S-ROLES.md) → [S-STAFF](screens/S-STAFF.md) → [S-CLIENTS](screens/S-CLIENTS.md) → [S-CLIENT](screens/S-CLIENT.md)
- 例外経路: S-SETTINGS → S-MASTER／S-PROFILE → S-CONNECTIONS
- 先に見る情報: 事業所、担当、操作権限と設定タブ
- 完了: 変更前に対象と現在の権限を確認し、重要操作の実行者を誤認しない。
- 自力復旧と禁止事項: 権限の低い人に開示を広げず、操作なし・閲覧のみを明示。
- 根拠: [F-03](findings.md#f-03)、[F-04](findings.md#f-04)、[F-17](findings.md#f-17)。フローは静的に整理し、上記すべての遷移を実行したという意味ではありません。

## W-10 ログ・バックアップ閲覧
- 誰: 監査閲覧担当・事業所管理担当
- 通常の順: [S-LOGS](screens/S-LOGS.md) → [S-BACKUP](screens/S-BACKUP.md)
- 例外経路: S-BACKUP → S-ERROR → S-BACKUP
- 先に見る情報: 成功時刻・証跡の有無、保持、行詳細への経路
- 完了: 証跡の日時・状態を確認。ダウンロードや復元は別の承認操作。
- 自力復旧と禁止事項: 実行なし・取得不可・失敗を区別。狭い画面でもマウスを必須にしない。
- 根拠: [F-02](findings.md#f-02)、[F-08](findings.md#f-08)。フローは静的に整理し、上記すべての遷移を実行したという意味ではありません。

## W-11 勤怠V2本人・訂正・審査（Draft）
- 誰: 職員・確認・審査担当
- 通常の順: [D-SELF](screens/D-SELF.md) → [D-SCHEDULE](screens/D-SCHEDULE.md) → [D-CORRECTION](screens/D-CORRECTION.md) → [D-REVIEW](screens/D-REVIEW.md)
- 例外経路: D-CORRECTION → D-CORRECTION／D-REVIEW → D-REVIEW
- 先に見る情報: 予定と実働、現在承認と候補、状態と期限、対象版
- 完了: 承認が揃わない値の表示なし。訂正の審査ができる場合だけ明示する。
- 自力復旧と禁止事項: 失効・版競合では現在の安全な再照合へ。旧承認値を書き換えず「保留」の次の手順を区別。
- 根拠: [F-13](findings.md#f-13)、[F-14](findings.md#f-14)。フローは静的に整理し、上記すべての遷移を実行したという意味ではありません。

## W-12 勤怠V2比較・設定・締め前／試算（開発中）
- 誰: 確認・審査担当・給与試算の限定利用者
- 通常の順: [D-SETTINGS](screens/D-SETTINGS.md) → [S-V2-COMPARE](screens/S-V2-COMPARE.md) → [G-CLOSE](screens/G-CLOSE.md) → [D-PAYROLL](screens/D-PAYROLL.md)
- 例外経路: D-SETTINGS → D-SETTINGS／G-CLOSE → G-CLOSE
- 先に見る情報: 対象事業所・期間、適用日と取得時刻、出典・版、確定候補と保留
- 完了: 正式判断ではない結果に限定。比較にかかった条件を追えること。
- 自力復旧と禁止事項: 履歴不足・不明・権限外を0にしない。実装・正式配備は今回対象外。
- 根拠: [F-12](findings.md#f-12)、[F-15](findings.md#f-15)、[F-16](findings.md#f-16)。フローは静的に整理し、上記すべての遷移を実行したという意味ではありません。
