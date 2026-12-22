# 問題台帳

**18件**。P0 0、P1 3、P2 13、P3 2。内訳は、既存ソースまたは合成で識別したもの16件と、実レイアウトで再確認を要する候補2件（F-06・F-10）。P0なしは今回の範囲での話です。P1のうちF-14は開発中の合成だけで、main稼働中の不具合ではありません。重大度は画面の0〜5点とは別に管理します。

| ID | 重大度 | 問題 | 範囲 | 根拠状態 |
| --- | --- | --- | --- | --- |
| [F-01](#f-01) | P1 | 取得失敗で統計の月・タブも画面から消える | current | reproduced-main-view-with-mocks |
| [F-02](#f-02) | P1 | モバイル幅のバックアップ詳細がポインタ入力に限られる | current | reproduced-component |
| [F-03](#f-03) | P2 | 提供記録ナビの見出し折りたたみがキーボードに出ない | current | reproduced-main-component-with-mocks |
| [F-04](#f-04) | P2 | 現在の画面がナビの色・太字以外に伝わりにくい | current | reproduced-main-component-with-mocks |
| [F-05](#f-05) | P2 | 対象の異なる3つの割増値を区切り記号だけで読ませる | current | confirmed-source |
| [F-06](#f-06) | P2 | 同名職員の試算Storyでは狭幅で情報を追いにくい | current | needs-real-layout-recheck |
| [F-07](#f-07) | P2 | 異常日時の理由が行アイコンのマウスTooltipにだけある | current | confirmed-source |
| [F-08](#f-08) | P2 | 空一覧が無言の汎用Boxになりロード・空・失敗の聞こえ方が不定 | current | confirmed-source |
| [F-09](#f-09) | P2 | 記録の警告が多い日に対応の優先順を見失いやすい | current | observed-composite |
| [F-10](#f-10) | P2 | モバイルの月次アクションが横に並び、次の操作の見当が付きにくい | current | needs-real-layout-recheck |
| [F-11](#f-11) | P3 | 通知の表示不能と「行先がない通知」の説明が統一されていない | current | confirmed-source |
| [F-12](#f-12) | P2 | 時間外比較の本題と監査用の計算用語が同列 | current | observed-component |
| [F-13](#f-13) | P2 | マイ勤怠の『表示保留』と勤務予定の次の行動が離れている | not-in-main | observed-gallery |
| [F-14](#f-14) | P1 | 訂正の版競合で審査を止める一方、解消手順への行先がない | not-in-main | observed-gallery |
| [F-15](#f-15) | P2 | 締め前確認の保留件数は分かるが解消担当と優先付けが弱い | not-in-main | observed-gallery |
| [F-16](#f-16) | P2 | 設定の現在値・適用日・出典・保留が同じ読み順で詰まる | not-in-main | observed-gallery |
| [F-17](#f-17) | P3 | 画面ヘッダーと操作の独自実装により規約の移行コストが残る | current | confirmed-source |
| [F-18](#f-18) | P2 | 復旧の「再試行・再読み込み・再ログイン」の説明が一律 | current | observed-component |

## F-01
**P1｜取得失敗で統計の月・タブも画面から消える**

- 対象: [S-STATS](screens/S-STATS.md)
- 再現／確認: 統計で別の月を選択し、取得を失敗させる。mainはAlertを返す早期returnのため、別の月・タブへ行く操作がなく、同じ範囲の再試行か失効時の回復に限定される。旧CSVが使える状態にはしない。
- 根拠: [src/app/app/statistics/page.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/statistics/page.tsx#L186-L220)。証跡 E-STATS-ROUTE は [再検証](evidence/reproduction.md) を参照。
- 改善: 月・軸を残し、読み込めた版だけにCSVを開放。通常失敗と認証失効は別経路。既存#516を優先し二重実装しない。
- 既存Issue・PR: #512 / PR #516（対応中）。施策 R-01。照合基準: 3.3.1, 3.3.3 を適用範囲内で使用。

## F-02
**P1｜モバイル幅のバックアップ詳細がポインタ入力に限られる**

- 対象: [S-BACKUP](screens/S-BACKUP.md)
- 再現／確認: テスト行あり、390px、Tab/Enterだけでバックアップ詳細を開く。xsのlistitemはクリックのみで、一覧列の「表示」はPC側だけ。ポインタでは同じ行を開ける。
- 根拠: [src/components/ui/DataTable.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/ui/DataTable.tsx#L59-L79), [src/app/app/backup/page.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/backup/page.tsx#L295-L354)。証跡 E-DATATABLE は [再検証](evidence/reproduction.md) を参照。
- 改善: モバイル行に名前付き「詳細を表示」を設け、PCの行操作と同じ読取・権限・フォーカス帰還。組織・対象外の表示を増やさない。
- 既存Issue・PR: 関連 #151 / #152（監査運用とは別）。施策 R-02。照合基準: 2.1.1, 4.1.2 を適用範囲内で使用。

## F-03
**P2｜提供記録ナビの見出し折りたたみがキーボードに出ない**

- 対象: [S-SHELL](screens/S-SHELL.md)、[S-REPORTS](screens/S-REPORTS.md)
- 再現／確認: 許可のあるナビで「提供記録一覧」見出しをTab/Enter/Spaceで操作する。見出しはクリック可能なBoxのみ、操作・展開状態の役割がない。下位リンクは既定展開なので全業務停止ではない。
- 根拠: [src/components/layout/AppLayout.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/layout/AppLayout.tsx#L455-L469)。証跡 E-SHELL-LAYOUT は [再検証](evidence/reproduction.md) を参照。
- 改善: ネイティブbuttonでaria-expanded/controls。既定展開、各リンク、認可を維持。PCとモバイルDrawerで同じ挙動。
- 既存Issue・PR: 検索上、同じ対象の進行Issue未発見。施策 R-03。照合基準: 2.1.1, 4.1.2 を適用範囲内で使用。

## F-04
**P2｜現在の画面がナビの色・太字以外に伝わりにくい**

- 対象: [S-SHELL](screens/S-SHELL.md)、[S-REPORTS](screens/S-REPORTS.md)、[S-EXPORT](screens/S-EXPORT.md)
- 再現／確認: 全件表示や今月の記録で、ナビリンクのアクセシブルな現在位置を見る。実装はスタイルのみで通常URLの無関係な検索条件が増えると無選択になり得る。
- 根拠: [src/components/layout/AppLayout.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/layout/AppLayout.tsx#L350-L355), [src/components/layout/AppLayout.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/layout/AppLayout.tsx#L381-L419)。証跡 E-SHELL-LAYOUT は [再検証](evidence/reproduction.md) を参照。
- 改善: 業務モードを識別する検索条件だけで選択を解決し、現在のリンクにaria-current、色以外のラベル・外形を併用する。
- 既存Issue・PR: 関連 #232 / #234（旧UI色統一、完了済み）。施策 R-03。照合基準: 1.3.1, 4.1.2 を適用範囲内で使用。

## F-05
**P2｜対象の異なる3つの割増値を区切り記号だけで読ませる**

- 対象: [S-STATS](screens/S-STATS.md)
- 再現／確認: 統計で予定・実績・差異の割増Chipを読む。一部ラベルは割増名に「値 / 値 / 値h」だけで、値がどの列か離れた通常合計と対応させる必要がある。
- 根拠: [src/app/app/statistics/page.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/statistics/page.tsx#L263-L293)。証跡 E-STATS は [再検証](evidence/reproduction.md) を参照。
- 改善: 「予定・実績・差」ラベルと単位を値に近接、手順とCSV列・数字は保つ。参考値と正式給与は同じカードにしない。
- 既存Issue・PR: #279 / #330（計算・転送とは別）。施策 R-07。照合基準: 1.3.1, 1.4.1 を適用範囲内で使用。

## F-06
**P2｜同名職員の試算Storyでは狭幅で情報を追いにくい**

- 対象: [S-STATS](screens/S-STATS.md)
- 再現／確認: 同名・詳細表示の独立Storyを390/768pxで開き、出典・担当詳細の見方を確認する。初回doc幅1296pxは固定幅ラッパーを含むため、製品の横溢れとは断定しない。試算の通常画面は既定OFF。
- 根拠: [src/components/statistics/StaffReportView.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/statistics/StaffReportView.tsx#L165-L241), [src/components/statistics/StatisticsViews.stories.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/statistics/StatisticsViews.stories.tsx)。証跡 E-STATS-ID は [再検証](evidence/reproduction.md) を参照。
- 改善: 実画面同条件で長名・同名・保留・1件以上を比較し、カードは状態→時刻→担当内訳、参照は必要時に開く。CSV仕様不変。
- 既存Issue・PR: #278 / #282（試算OFFと合成回帰）。施策 R-07。照合基準: 1.4.10 を適用範囲内で使用。

## F-07
**P2｜異常日時の理由が行アイコンのマウスTooltipにだけある**

- 対象: [S-REPORTS](screens/S-REPORTS.md)、[S-AI](screens/S-AI.md)
- 再現／確認: 開始／終了に異常のある合成行で、アイコンに触らず異常理由を得る経路を調べる。「確認・修正」は表示されるが、理由はアイコンTooltip内。
- 根拠: [src/components/record/RecordListTable.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/record/RecordListTable.tsx#L36-L46), [src/app/app/reports/ReportsClientPage.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/reports/ReportsClientPage.tsx#L283-L299)。証跡 E-REPORTS は [再検証](evidence/reproduction.md) を参照。
- 改善: 日付の直後に「期間を確認」等の短い可視理由を表示し行の操作に関連付ける。異常検知や承認ルールは変更しない。
- 既存Issue・PR: #282 / #329（既存の操作数・帳票速度は範囲外）。施策 R-06。照合基準: 1.4.1, 2.1.1 を適用範囲内で使用。

## F-08
**P2｜空一覧が無言の汎用Boxになりロード・空・失敗の聞こえ方が不定**

- 対象: [S-REPORTS](screens/S-REPORTS.md)、[S-AI](screens/S-AI.md)、[S-BACKUP](screens/S-BACKUP.md)、[S-LOADING](screens/S-LOADING.md)
- 再現／確認: 絞り込みの結果が空に変わる。RecordListTableは通常のテキストBox、DataTableの空モバイルではlistitemを持たないlistになっておりaxeが検出。空や取得不能を同じ意味にしない。
- 根拠: [src/components/record/RecordListTable.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/record/RecordListTable.tsx#L49-L90), [src/components/ui/DataTable.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/ui/DataTable.tsx#L59-L79), [src/components/ui/Layout.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/ui/Layout.tsx#L181-L198)。証跡 E-REPORTS-EMPTY, E-BACKUP, R-STATE は [再検証](evidence/reproduction.md) を参照。
- 改善: 結果件数と原因別の空状態を一度だけ読み上げる。禁止・構成不足・真の0件を分離。空・ロード時に空のlistランドマークを居座らせない。
- 既存Issue・PR: #328 / #329（取得失敗と一覧）。施策 R-04。照合基準: 1.3.1, 4.1.3 を適用範囲内で使用。

## F-09
**P2｜記録の警告が多い日に対応の優先順を見失いやすい**

- 対象: [S-REC-FORM](screens/S-REC-FORM.md)
- 再現／確認: AI出典未確認、入力不備、未選択の区間が重なる合成例を読み、送信前に直すべき項目を区別する。表示順は実装条件順で、保存を妨げる／注意だけが同じ見た目になる。
- 根拠: [src/app/app/record/[clientId]/page.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/record/%5BclientId%5D/page.tsx#L94-L125)。証跡 E-REC-FEEDBACK, E-RECORD-AI は [再検証](evidence/reproduction.md) を参照。
- 改善: 上部に阻害項目の要約と入力位置への移動、参考警告は該当欄横に。検査・必須項目・クリック数・既存AI出典の非阻害は維持。
- 既存Issue・PR: #282 / #327 / #515（#523で実装包含）。施策 R-06。照合基準: 3.3.1, 3.3.3 を適用範囲内で使用。

## F-10
**P2｜モバイルの月次アクションが横に並び、次の操作の見当が付きにくい**

- 対象: [S-SHIFTS](screens/S-SHIFTS.md)
- 再現／確認: 390px合成の月次アクションは複数の一行ボタンを横配置。初回Storyで601pxになったが、フレーム影響があるため実画面判定は未確認。処理を始める操作と相談・取消を同じ段にしない。
- 根拠: [src/components/shifts/manage/ShiftMonthActions.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/shifts/manage/ShiftMonthActions.tsx), [src/app/app/shifts/manage/page.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/shifts/manage/page.tsx)。証跡 E-SHIFTS は [再検証](evidence/reproduction.md) を参照。
- 改善: 対象月と主要CTAを先に、補助操作は折り返し又はメニューへ。確認済・未確定の境界や destructive 操作の確認を維持。
- 既存Issue・PR: #294（本人予定は別）。施策 R-05。照合基準: 1.4.10, 2.4.11 を適用範囲内で使用。

## F-11
**P3｜通知の表示不能と「行先がない通知」の説明が統一されていない**

- 対象: [S-NOTICES](screens/S-NOTICES.md)
- 再現／確認: 通知に行先を持てない既存fixtureを開く。通知自体は読め、行先を示せない場合のガードは機能するが、通知を読んだ後にどこへ向かうかを種別ごとに伝える余地がある。
- 根拠: [src/components/ui/NotificationsPopover.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/ui/NotificationsPopover.tsx), [src/components/layout/NotificationsController.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/layout/NotificationsController.tsx)。証跡 E-NOTIFY-ERR は [再検証](evidence/reproduction.md) を参照。
- 改善: 通知一覧の状態語彙を統一し、権限と状態を再確認できる既存業務一覧だけへ案内。個人情報、例外や回復先を推測しない。
- 既存Issue・PR: #332（未読取得は別）。施策 R-04。照合基準: 4.1.3 を適用範囲内で使用。

## F-12
**P2｜時間外比較の本題と監査用の計算用語が同列**

- 対象: [S-V2-COMPARE](screens/S-V2-COMPARE.md)
- 再現／確認: 週・月またぎの合成Storyを390/1280で開く。表は見出しと区間を持つ一方、「日次と独立週次の和集合」「D∩W」等が前後の表に密集し、まずどの差を解釈するかが目次から分からない。
- 根拠: [src/features/attendance-v2/comparison/AttendanceBoundaryComparison.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/features/attendance-v2/comparison/AttendanceBoundaryComparison.tsx#L133-L193)。証跡 E-V2-COMPARE, E-V2-HELD は [再検証](evidence/reproduction.md) を参照。
- 改善: 冒頭に「差がある／保留／同じ」を比較限定として表示し、差が増えた実働区間の説明を1つ。数式・参照・区間表は必要な時だけ開く。
- 既存Issue・PR: #283 / #279 / #293 / #296。施策 R-08。照合基準: 1.3.1, 3.3.2 を適用範囲内で使用。

## F-13
**P2｜マイ勤怠の『表示保留』と勤務予定の次の行動が離れている**

- 対象: [D-SELF](screens/D-SELF.md)、[D-SCHEDULE](screens/D-SCHEDULE.md)
- 再現／確認: 合成マイ勤怠の390pxで、表示保留の説明、確認済欄の「表示できません」、予定の箇条書きが縦に続く。正式結果を出さない措置は正しく、足りない承認の所在・次に見る予定や申請への到達が最初の画面では弱い。
- 根拠: [#504](https://github.com/shougayaki-1/care-record/pull/504), [#517](https://github.com/shougayaki-1/care-record/pull/517)。証跡 E-DRAFT-SELF, E-DRAFT-SCHEDULE は [再検証](evidence/reproduction.md) を参照。
- 改善: 「何が見える・何が未確定」を一度で伝え、予定・自分の申請への既存の安全な参照を並べる。新しい数値や対象外の承認情報は開示しない。
- 既存Issue・PR: #306 / #294 / #288 / #455。施策 R-09。照合基準: 1.3.1, 3.3.3 を適用範囲内で使用。

## F-14
**P1｜訂正の版競合で審査を止める一方、解消手順への行先がない**

- 対象: [D-REVIEW](screens/D-REVIEW.md)、[D-CORRECTION](screens/D-CORRECTION.md)
- 再現／確認: 合成の「根拠の版変更、操作保留」で承認・差戻しが消える。警告は「解消手順を確認してください」と表示されるが、同じ画面では担当・再読み込み・安全な審査一覧への選択肢が現れない。実環境の権限経路は未検証。
- 根拠: [#513](https://github.com/shougayaki-1/care-record/pull/513)。証跡 E-DRAFT-CONFLICT, E-DRAFT-PENDING は [再検証](evidence/reproduction.md) を参照。
- 改善: 拒否を緩めず、最新版再照合または一覧に戻る本人・審査者別の導線を提示。根拠旧版は表示可否が再確認できるまで復元せず、再提出や自動承認も行わない。
- 既存Issue・PR: #291 / #285（既存DraftのUI改善）。施策 R-10。照合基準: 3.3.3, 4.1.3 を適用範囲内で使用。

## F-15
**P2｜締め前確認の保留件数は分かるが解消担当と優先付けが弱い**

- 対象: [G-CLOSE](screens/G-CLOSE.md)
- 再現／確認: 締め前合成「確定候補1・保留2」で、期限が自動延長されない説明は明確。保留解除にまず取りかかる項目、担当、戻る確認先の読み分けが必要。正式締めのrouteはmain上にない。
- 根拠: [#505](https://github.com/shougayaki-1/care-record/pull/505), 合成Galleryの締め前確認。証跡 E-DRAFT-PREFLIGHT は [再検証](evidence/reproduction.md) を参照。
- 改善: 確定候補と保留を明確に分離し、保留単位で原因・手動解消先・権限と期日を載せる。ボタンを足すだけで締めを有効化しない。
- 既存Issue・PR: #292 / #304。施策 R-10。照合基準: 1.3.1, 3.3.3 を適用範囲内で使用。

## F-16
**P2｜設定の現在値・適用日・出典・保留が同じ読み順で詰まる**

- 対象: [D-SETTINGS](screens/D-SETTINGS.md)
- 再現／確認: 合成の設定照会で適用日、表示件数、現在値と「値なし・保留」を続けて読む。日付条件と、どの値の根拠がなく何が適用されないかの対応を利用者が読み解く必要がある。
- 根拠: [#507](https://github.com/shougayaki-1/care-record/pull/507)。証跡 E-DRAFT-SETTINGS は [再検証](evidence/reproduction.md) を参照。
- 改善: 適用日→解決済の値→出典の順の表。値なし／保留／明示0・falseを表示上区別。「設定変更」と誤認させず、現在の読取権限を維持。
- 既存Issue・PR: #284 / #509（後者は仕様・計画のみ）。施策 R-11。照合基準: 1.3.1, 3.3.2 を適用範囲内で使用。

## F-17
**P3｜画面ヘッダーと操作の独自実装により規約の移行コストが残る**

- 対象: [S-STATS](screens/S-STATS.md)、[S-CLIENTS](screens/S-CLIENTS.md)、[S-PROFILE](screens/S-PROFILE.md)、[S-SHIFTS](screens/S-SHIFTS.md)
- 再現／確認: 共通InnerPageHeader／AppButtonの規約と、統計のTypography自前ヘッダー・ページ局所ボタンを比較。許容されたMUIレイアウトやPDF・OAuth色は対象外。
- 根拠: [src/app/app/statistics/page.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/statistics/page.tsx#L202-L242), [src/app/app/profile/page.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/profile/page.tsx#L248-L301), [docs/ui-system.md](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/docs/ui-system.md#L23-L34)。証跡 E-STATS, R-DS は [再検証](evidence/reproduction.md) を参照。
- 改善: 新たにデザイン基盤を置換せず、標準部品の利用と例外基準をコードレビューとStorybookで明示。既存業務に揃わないものだけ修正。
- 既存Issue・PR: #232 / #234（旧の完了範囲を維持）。施策 R-05。照合基準: 2.4.6 を適用範囲内で使用。

## F-18
**P2｜復旧の「再試行・再読み込み・再ログイン」の説明が一律**

- 対象: [S-ERROR](screens/S-ERROR.md)、[S-OFFLINE](screens/S-OFFLINE.md)、[S-APP](screens/S-APP.md)
- 再現／確認: チャンク失敗の合成表示で複数の操作から選ぶ。エラーを隠し、生データを出さないのは正しいが、どれを最初に行うか・入力済み内容が保存されたかは通知から判断できない。
- 根拠: [src/components/auth/RecoveryError.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/components/auth/RecoveryError.tsx#L12-L34), [src/app/app/page.tsx](https://github.com/shougayaki-1/care-record/blob/ca51f59555e4051d513702203e5d08b783e66d9a/src/app/app/page.tsx#L14-L33)。証跡 E-ERR, E-OFFLINE は [再検証](evidence/reproduction.md) を参照。
- 改善: 再試行を第一候補にし、再読み込み・再ログインの影響を短く区別。保存状態が未知なら保証せず、二重送信を促さない。
- 既存Issue・PR: #29（既存復旧経路は維持）。施策 R-04。照合基準: 3.3.3, 4.1.3 を適用範囲内で使用。
