'use client';

import { useId } from 'react';
import { Accordion, AccordionDetails, AccordionSummary, Box, List, ListItem, ListItemText, Stack, Typography } from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';

type Props = {
  variant?: 'page' | 'dialog';
};

export function AiInfoPanel({ variant = 'page' }: Props) {
  const accordionId = useId();
  const sections = [
    { title: '対応形式・機能', items: [
      'PDFは複数記録を自動検出して個別に取り込めます。',
      '複数枚にまたがる記録は画像をグループ化できます。',
    ] },
    { title: '使い方', items: variant === 'dialog' ? [
      'ファイルを選択して「AIで読み取る」を押す。',
      '読み取り結果を確認・修正してから保存する。',
    ] : [
      'ファイルを選択またはドラッグ&ドロップする。',
      '複数画像が1件の記録の場合は「1記録としてまとめる」で結合する。',
      '「AIで読み取る」を押すと結果が順次追加される。',
      '各行の日付・スタッフ・利用者を確認、必要に応じて修正する。',
      '確認済みの記録を下書き保存する。',
    ] },
    { title: '安全性・プライバシー', items: [
      'Google Vertex AI（Gemini）を使用。データ処理追加契約（DPA）の適用により、送信した記録情報がAIのトレーニングに使用されることはありません。',
      'アップロードされたファイルはAI処理後に保持されません。サーバーやクラウドストレージには保存されません。',
      'AI取込操作はすべて監査ログに記録されます（誰が・いつ・何件処理したか）。',
    ] },
    { title: '注意点', items: [
      'AIの読み取り結果は必ず目視で確認してください。特に氏名・日付・時刻はミスが起きやすい箇所です。',
      '信頼度が低い項目は特に注意が必要です。',
      '手書きが薄い・汚れがある・傾きが大きいと読み取り精度が下がります。できるだけ明るく正面から撮影してください。',
      '記録の最終的な正確性を確認する責任はスタッフにあります。AIによる下書きはあくまで補助です。',
    ] },
  ];
  return (
    <Box sx={{ mb: variant === 'page' ? 2 : 1, minWidth: 0 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5, overflowWrap: 'anywhere' }}>
        PDF・JPEG・PNG・WebP（1ファイル最大10MB）。読み取り結果は必ず原本と照合してください。
      </Typography>
      <Accordion disableGutters elevation={0} sx={{ '&:before': { display: 'none' }, bgcolor: 'transparent' }}>
        <AccordionSummary id={`${accordionId}-summary`} aria-controls={`${accordionId}-content`}
          expandIcon={<ExpandMoreIcon />} sx={{ px: 0 }}>
          <Typography variant="body1" color="primary" fontWeight={500}>AI取込の使い方・注意点</Typography>
        </AccordionSummary>
        <AccordionDetails sx={{ px: 0, pt: 0 }}>
          <Stack spacing={2}>
            {sections.map(section => <Box component="section" key={section.title} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <Typography component="h3" variant="subtitle1" fontWeight={500}>{section.title}</Typography>
              <List dense disablePadding sx={{ listStyle: 'disc', pl: 3 }}>
                {section.items.map(text => <ListItem key={text} sx={{ display: 'list-item', py: 0.25, px: 0 }}>
                  <ListItemText primaryTypographyProps={{ variant: 'body1' }} primary={text} />
                </ListItem>)}
              </List>
            </Box>)}
          </Stack>
        </AccordionDetails>
      </Accordion>
    </Box>
  );
}
