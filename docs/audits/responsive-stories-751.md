# #751 画面幅別の操作と表示

基点 06f93bbd。Storybookのviewport設定へ幅を渡し、各対象Storyの実行前に window.innerWidth と一致することを検証する。設定なしの既定試験も維持。Vitestの外枠だけを変更しない。再実行例は次のとおり。

```sh
for width in 320 360 412 599 600 768 1280; do
  VITE_STORY_WIDTH=$width npm run test:ui -- AccountList.stories AiImportReviewTable.stories AppButton.stories RolePermissionsMatrix.stories --reporter=verbose -t 'Accounts|Invitation|Member|Partial Save Failure|Record Header Desktop|Disabled|^Owner$|Shift Write Options'
done
npm run test:ui -- AccountList.stories AiImportReviewTable.stories AppButton.stories RolePermissionsMatrix.stories
```

Chromiumで指定7幅の対象操作と既定の4ファイル29件を確認。幅別の抽出ではシナリオ数を加算していない。アカウントは実画面の sm 境界でモバイルとPCを切り替え、招待・メンバーのメニューとEsc後の復帰を確認。招待メニューが開き切る前の可視性判定は遷移完了まで待つ。取込は保存済みと失敗を異なる時間で識別し、表示されているカードまたは表で失敗した行だけが再試行対象と確認。

5操作は負荷条件。既定の通常ボタンも別に確認した。PC幅では全ボタンを収め、狭い領域では横移動、折返し、Tab、名前とフォーカス時の表示領域との重なりを検証。**残件**として600pxで「下書き」にTab移動した際、ボタン右端599.375pxが領域右端576pxを超える。ラベル名取得・フォーカス・横移動は可能だが全体の自動表示は未達。共通部品のスクロール挙動は未変更。

保存中の権限表は横スクロール領域をキーボードで選べず、600pxで scrollable-region-focusable に失敗した。表に名前付きのフォーカス可能領域を設け、権限や保存状態は変更していない。編集時・保存中ともに右端までの scrollLeft は600pxでChromium 142px、WebKit 143px、768pxで両方0。領域へのフォーカスとプログラムによる右端への移動を確認し、実キーボードの連続操作や読み上げソフトは未検証。WebKitは既存の vitest.config.ts のブラウザー名だけを webkit に替えた一時構成で `RolePermissionsMatrix.stories --reporter=verbose -t 'Owner|Disabled'` を実行。CI構成は変更していない。
