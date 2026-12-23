# アクセシビリティとモバイルでの復帰

MacのChromium合成390/1280 CSS px と #531の追加幅を参照した。実端末、VoiceOver/TalkBack、全キーボード経路、規格適合は未検証。

- 通知でEnterで開きEscapeで元ボタンにfocusが戻ることを両幅で観察。同じ画面内のポップオーバーだけで、別画面へ移動した後に通知キューやfocusが戻る証明ではない。
- 先行#531の同一mainでバックアップ狭幅の詳細はポインタ中心。明示詳細ボタンを提供し、閉じた後に元の行、消えたら許可された近傍行または一覧見出しにfocus。
- フィルタから行が消える場合「1件を処理しました」と次の候補は再取得後に区別。権限外のレコードや件数を含めない。沈黙せずステータスを通知する。
- モーダルは短い確認、長い原本比較は見出しのある本文。Esc、取消、業務の戻るを区別する。小画面に二面分割を強制せず、一面と戻り先を基本とする。
- aria-currentはナビの現在地、パンくずは今の業務。query付きの帳票も同じ見出しに戻る。ページを復元する際は現在の検証済み行を基準にし、意味のない自動スクロールをしない。

[WCAG 2.2](https://www.w3.org/TR/WCAG22/)のKeyboard、Focus Order、Focus Not Obscured、Status Messagesと[WAI-ARIA APG Dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)を参照した提案。 [合成観察](evidence/observations.md)
