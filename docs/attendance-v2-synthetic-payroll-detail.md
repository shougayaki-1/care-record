# 架空の給与明細を確認する

勤怠V2の既存の給与試算画面で対象を選択し、「明細の架空例を見る」を開く。入場条件や実業務の保留表示は変更しない。画面は選択中の職員・対象月の値を一切受け取らず、固定の架空例のみを端末内に表示する。

| 操作 | 確認できること | この画面がしないこと |
|---|---|---|
| 給与明細 → 項目を開く | X10の6項目が控除前306,150円。例：訪問手当17,000円＝85件×200円。単価計算と提供額、参照資料と版を区別。 | 85件の個別実績・現行の職員や実際の単価を読み込まない。架空の根拠表示は承認済み原本への遷移ではない。 |
| 手当と経費 | X11は手当A/Bの高い方200円と手当C 300円を採用。別の経費例は移動200円と駐車500円。 | 別の例の合計や正式な法定割増の判定は出さない。 |
| 訂正前後とCSV → G0／G1／G2 | 同じ対象期間の架空候補は13,540→19,540→17,540円。G2の直前との差は−2,000円・−3,600秒。対照元のない初版、時間が未確認の版を区別。 | 正式な訂正、締め、発行処理、前々版からの累積差を出さない。 |
| CSV列の見本で単位を変更 | G2は秒の形式で「0003 / 36000 / 17540」、時間の形式で「17540 / 0003 / 10.00」。G0は実働未確認なので行を表示しない。先頭ゼロも保持。 | 架空の行IDは説明用。実ファイル、給与ソフト取込、Excel、外部送信は行わない。 |

### 元の資料

- [X10の原精度・提供値の試験](../src/features/attendance-v2/gross-pay/grossPayComponents.test.ts)、[#718関連：85件目の個別照合と返却済み総額](../src/app/app/attendance-v2/admin/ordinary-payroll-candidate/multirateVisitReview.test.tsx)。
- [X11の手当選択](../src/features/attendance-v2/premium-overlap/classifyPremiumOverlap.test.ts)、[賃金と合成経費の独立照合](../src/features/attendance-v2/approved-allocation-trace/approvedAllocationTrace.test.ts)。
- [#722関連：合成訂正履歴の原値と直前版との差分](../src/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidate.test.ts)。「keeps the second adjustment relative…」および「independent payroll source verification…」参照。G0に根拠のない実働時間を加えていない。
- [試算画面の既存の機能](attendance-v2-payroll-trial-workspace.md)、[CSV列変換の契約](attendance-v2-payroll-csv-preview.md)。新しい正式算定や書式変換器は追加しない。

### 残る受入範囲

- #301：版付き元実績・単価の実務での追跡、単価競合と原精度、独立した算定元の照合。
- #302：法定額の充当・不足・月60時間や休日/深夜の交差に関する正式な判定。独自手当の例では代用しない。
- #303：根拠・承認・配分・費用分類の通し検証。経費表示を正式な精算には使用しない。
- #304：実対象の専用権限、月次・年次予測、最低賃金や異常検知。既存の時給差デモや架空の訂正履歴だけでは満たさない。
- #305：独立した正式出力承認、版付きテンプレート保存、実ファイルと各給与ソフトの検証・履歴。本機能は列の見本のみ。

V2を有効にせず、DB・API・環境設定・既存形式は変更しない。UIの合成確認を正式給与の受入またはIssueクローズに数えない。
