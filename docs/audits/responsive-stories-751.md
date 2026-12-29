# #751 画面幅別の操作と表示

基点 06f93bbd。Storybookのviewport設定へ幅を渡し、各対象Storyの実行前に window.innerWidth と一致することを検証する。設定なしの既定試験も維持。Vitestの外枠だけを変更しない。再実行例は次のとおり。

```sh
for width in 320 360 412 599 600 768 1280; do
  VITE_STORY_WIDTH=$width npm run test:ui -- AccountList.stories AiImportReviewTable.stories AppButton.stories RolePermissionsMatrix.stories --reporter=verbose -t 'Accounts|Invitation|Member|Partial Save Failure|Record Header Desktop|Normal Record|Disabled|^Owner$|Shift Write Options'
done
npm run test:ui -- AccountList.stories AiImportReviewTable.stories AppButton.stories RolePermissionsMatrix.stories
```

Chromiumで指定7幅の対象操作と既定の4ファイル29件を確認。幅別の抽出ではシナリオ数を加算していない。アカウントは実画面の sm 境界でモバイルとPCを切り替え、招待・メンバーのメニューとEsc後の復帰を確認。招待メニューが開き切る前の可視性判定は遷移完了まで待つ。取込は保存済みと失敗を異なる時間で識別し、表示されているカードまたは表で失敗した行だけが再試行対象と確認。

5操作のStoryは負荷条件。実画面の [記録状態別の分岐](../../src/app/app/record/%5BclientId%5D/page.tsx) では承認待ちの「承認」と承認済みの「承認取消」、下書きの「送信」が同時には出ない。5操作の合成列では600pxで「下書き」右端599.375pxが領域右端576pxを超える。負荷条件はラベル名・Tab・横移動を検証し、共通の ScrollableActions の挙動は変更していない。

通常操作は別に [RecordFormHeader](../../src/components/ui/RecordFormLayout.tsx) の下書き・承認待ち・承認済み・長い利用者名の新規記録を対象にした。新規記録では「下書き」「送信」の2操作でも、Tab移動後の送信右端が600pxで630.42px（領域右端576px）、768pxで756.86px（同744px）になった。そこで記録ヘッダーの操作列に限り、フォーカスされた操作が隠れた分だけ横位置を調整した。操作や入力の追加はない。

統合候補 e3ef0146 の隔離コピーとロック版依存で上記修正を確認した。Chromiumで通常4状態のTab・Shift+Tab移動とボタン全幅の包含を指定7幅で検証し、既定幅の AppButton と RecordFormLayout の19件も成功した。これは実コンポーネントに状態別の操作を渡す試験で、認証済みの業務全体の試験は含まない。

保存中の権限表は横スクロール領域をキーボードで選べず、600pxで scrollable-region-focusable に失敗した。表に名前付きのフォーカス可能領域を設け、権限や保存状態は変更していない。編集時・保存中ともに右端までの scrollLeft は600pxでChromium 142px、WebKit 143px、768pxで両方0。領域へのフォーカスとプログラムによる右端への移動を確認し、実キーボードの連続操作や読み上げソフトは未検証。WebKitは既存の vitest.config.ts のブラウザー名だけを webkit に替えた一時構成で `RolePermissionsMatrix.stories --reporter=verbose -t 'Owner|Disabled'` を実行。CI構成は変更していない。
