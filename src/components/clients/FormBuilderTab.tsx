'use client';

import { useState } from 'react';

import AddCircleIcon from '@mui/icons-material/AddCircle';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import CheckBoxIcon from '@mui/icons-material/CheckBox';
import CommentIcon from '@mui/icons-material/Comment';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteIcon from '@mui/icons-material/Delete';
import TitleIcon from '@mui/icons-material/Title';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';

import type { FormItem } from '@/constants/formTemplates';
import { DynamicFormField, type DynamicFormValue } from '@/components/ui/DynamicFormField';
import {
  Box,
  Button,
  Card,
  Collapse,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@/components/ui/mui';

type Props = {
  formItems: FormItem[];
  onOpenCopy: () => void;
  onAddField: (index: number) => string;
  onRemoveField: (index: number) => void;
  onUpdateField: (index: number, key: keyof FormItem, value: FormItem[keyof FormItem]) => void;
  onMoveField: (index: number, direction: 'up' | 'down') => void;
  onMoveFieldTo: (index: number, targetIndex: number) => void;
  getOptions: (options?: string) => string[];
  onUpdateOption: (index: number, optionIndex: number, value: string) => void;
  onAddOption: (index: number) => void;
  onRemoveOption: (index: number, optionIndex: number) => void;
  onMoveOption: (index: number, optionIndex: number, direction: 'up' | 'down') => void;
};

export function FormBuilderTab({
  formItems,
  onOpenCopy,
  onAddField,
  onRemoveField,
  onUpdateField,
  onMoveField,
  onMoveFieldTo,
  getOptions,
  onUpdateOption,
  onAddOption,
  onRemoveOption,
  onMoveOption,
}: Props) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, DynamicFormValue>>({});
  const [previewDetails, setPreviewDetails] = useState<Record<string, string>>({});
  const addAt = (index: number) => setExpandedId(onAddField(index));
  const typeLabel = (type: FormItem['type']) => ({
    section: '見出し', checkbox: '実施した／していない', multicheckbox: '複数選ぶ',
    text: '文章で書く', number: '数値を入れる', select: '1つ選ぶ', time: '時刻を入れる',
  })[type];
  return (
    <Box>
      <Stack spacing={2} mb={3}>
        <Box>
          <Typography component="h2" variant="h6">設問</Typography>
          <Typography variant="body2" color="text.secondary">
            設問を開いて内容を編集できます。追加した設問はすぐ下に表示されます。
          </Typography>
        </Box>
        <Button variant="outlined" startIcon={<ContentCopyIcon />} onClick={onOpenCopy} sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' } }}>
          テンプレート読込 / コピー
        </Button>
      </Stack>
      <Stack spacing={0} pb={2}>
        {formItems.map((item, index) => (
          <Box key={item.id}>
          <Box sx={{ overflow: 'visible', borderBottom: 1, borderColor: 'divider',
            bgcolor: item.type === 'section' ? 'background.tint' : 'background.paper' }}>
              <Button
                onClick={() => setExpandedId(expandedId === item.id ? null : item.id)}
                aria-expanded={expandedId === item.id}
                endIcon={<ExpandMoreIcon sx={{ transform: expandedId === item.id ? 'rotate(180deg)' : undefined }} />}
                sx={{ width: '100%', px: { xs: 2, sm: 2.5 }, py: 2, justifyContent: 'space-between', textAlign: 'left', textTransform: 'none', color: 'text.primary', '& .MuiButton-endIcon': { flexShrink: 0, ml: 2 } }}
              >
                <Box component="span" sx={{ display: 'flex', flexDirection: 'column', minWidth: 0, alignItems: 'flex-start' }}>
                  <Typography component="span" variant="caption" color="text.secondary">{index + 1}番目の設問 · {typeLabel(item.type)}</Typography>
                  <Typography component="span" variant="subtitle1" sx={{ overflowWrap: 'anywhere' }}>{item.label || '新しい設問'}</Typography>
                </Box>
              </Button>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, px: { xs: 2, sm: 2.5 }, py: 0.75, borderTop: '1px solid', borderColor: 'divider' }}>
                <Typography variant="caption" color="text.secondary" sx={{ mr: 0.5 }}>順番</Typography>
                <IconButton size="small" aria-label={`${item.label || '設問'}を上へ`} onClick={() => onMoveField(index, 'up')} disabled={index === 0}><ArrowUpwardIcon fontSize="small" /></IconButton>
                <IconButton size="small" aria-label={`${item.label || '設問'}を下へ`} onClick={() => onMoveField(index, 'down')} disabled={index === formItems.length - 1}><ArrowDownwardIcon fontSize="small" /></IconButton>
              </Box>
              <Collapse in={expandedId === item.id} unmountOnExit>
              <Stack direction={{ xs: 'column', md: 'row' }} alignItems="flex-start" spacing={2} sx={{ p: { xs: 2, sm: 2.5 }, borderTop: '1px solid', borderColor: 'divider' }}>
                <Stack direction={{ xs: 'row', md: 'column' }} spacing={0.5} sx={{ width: { xs: '100%', md: 'auto' }, justifyContent: { xs: 'space-between', md: 'flex-start' } }}>
                  <IconButton color="error" size="small" aria-label="設問を削除" onClick={() => onRemoveField(index)}><DeleteIcon fontSize="small" /></IconButton>
                </Stack>
                <Box sx={{ flexGrow: 1, width: '100%' }}>
                  <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} mb={1}>
                    <TextField select label="回答方法" size="small" value={item.type} onChange={(event) => { const nextType = event.target.value as FormItem['type']; onUpdateField(index, 'type', nextType); onUpdateField(index, 'detailMode', nextType === 'number' ? 'always' : 'conditional'); }} sx={{ width: { xs: '100%', md: 'auto' }, minWidth: { md: 180 } }} slotProps={{ input: { startAdornment: item.type === 'section' ? <TitleIcon sx={{ mr: 1, color: 'primary.main' }} /> : null } }}>
                      <MenuItem value="section" sx={{ fontWeight: 'bold', color: 'primary.main' }}>見出し</MenuItem>
                      <Divider />
                      <MenuItem value="checkbox">実施した／していない</MenuItem>
                      <MenuItem value="multicheckbox">複数選ぶ</MenuItem>
                      <MenuItem value="text">文章で書く</MenuItem>
                      <MenuItem value="number">数値を入れる</MenuItem>
                      <MenuItem value="select">1つ選ぶ</MenuItem>
                      <MenuItem value="time">時刻を入れる</MenuItem>
                    </TextField>
                    <TextField label={item.type === 'section' ? 'セクション名' : '質問内容'} size="small" fullWidth value={item.label} onChange={(event) => onUpdateField(index, 'label', event.target.value)} sx={{ '& .MuiInputBase-input': { fontWeight: item.type === 'section' ? 500 : 400 } }} />
                    {item.type !== 'section' && <FormControlLabel control={<Switch size="small" checked={item.required} onChange={(event) => onUpdateField(index, 'required', event.target.checked)} />} label="回答を必須にする" sx={{ minWidth: 150, alignSelf: { xs: 'flex-start', md: 'center' } }} />}
                  </Stack>
                  {(item.type === 'checkbox' || item.type === 'multicheckbox' || item.type === 'select' || item.type === 'number') && (
                      <Box><FormControlLabel control={<Switch size="small" color="primary" checked={!!item.hasDetail} onChange={(event) => { onUpdateField(index, 'hasDetail', event.target.checked); if (item.type === 'number') onUpdateField(index, 'detailMode', 'always'); }} />} label={<Box display="flex" alignItems="center" gap={0.5}><CommentIcon fontSize="small" color="action" />補足欄を表示する</Box>} sx={{ mb: 0.5, ml: { xs: 0, sm: 1 } }} />
                      {item.hasDetail && <Typography variant="caption" color="text.secondary" display="block">{item.detailMode === 'always' || item.type === 'number' ? '回答の下に常に表示' : item.type === 'checkbox' ? '「実施した」を選んだ時に表示' : '「他」を含む選択肢を選んだ時に表示'}</Typography>}</Box>
                  )}
                  {(item.type === 'select' || item.type === 'multicheckbox') && (
                    <Box sx={{ mt: 0.5 }}>
                      <Typography variant="caption" color="text.secondary" display="flex" alignItems="center" gap={0.5} sx={{ mb: 0.75 }}><CheckBoxIcon sx={{ fontSize: 16 }} />選択肢</Typography>
                      <Stack spacing={0.75}>
                        {getOptions(item.options).map((option, optionIndex, options) => {
                          const label = `選択肢 ${optionIndex + 1}「${option.trim() || '未入力'}」`;
                          return (
                            <Stack key={optionIndex} direction="row" spacing={0.5} alignItems="center">
                              <TextField size="small" fullWidth value={option} placeholder={`選択肢 ${optionIndex + 1}`} onChange={(event) => onUpdateOption(index, optionIndex, event.target.value)} />
                              <IconButton size="small" aria-label={`${label}を上へ`} onClick={() => onMoveOption(index, optionIndex, 'up')} disabled={optionIndex === 0}><ArrowUpwardIcon fontSize="small" /></IconButton>
                              <IconButton size="small" aria-label={`${label}を下へ`} onClick={() => onMoveOption(index, optionIndex, 'down')} disabled={optionIndex === options.length - 1}><ArrowDownwardIcon fontSize="small" /></IconButton>
                              <IconButton size="small" aria-label={`${label}を削除`} color="error" onClick={() => onRemoveOption(index, optionIndex)}><DeleteIcon fontSize="small" /></IconButton>
                            </Stack>
                          );
                        })}
                        <Button size="small" startIcon={<AddCircleIcon />} onClick={() => onAddOption(index)} sx={{ alignSelf: 'flex-start' }}>選択肢を追加</Button>
                      </Stack>
                    </Box>
                  )}
                  {formItems.length > 1 && <TextField select size="small" label="移動先" value="" onChange={(event) => onMoveFieldTo(index, Number(event.target.value))} sx={{ mt: 2, minWidth: 'min(100%, 14rem)', maxWidth: '100%' }}>
                    <MenuItem value="" disabled>選択してください</MenuItem>
                    {formItems.map((target, targetIndex) => targetIndex !== index && <MenuItem key={target.id} value={targetIndex}>{targetIndex + 1}番目</MenuItem>)}
                  </TextField>}
                  <Box sx={{ mt: 2 }}>
                    <Button size="small" onClick={() => setPreviewId(previewId === item.id ? null : item.id)}>入力画面の表示例</Button>
                    <Collapse in={previewId === item.id} unmountOnExit>
                      <Card sx={{ p: 2, mt: 1 }}>
                        {item.type === 'section' ? <Typography variant="h6">{item.label || '見出し'}</Typography> : <DynamicFormField item={item} value={previewAnswers[item.id]} detailValue={previewDetails[item.id] ?? ''} onChange={(value) => setPreviewAnswers((previous) => ({ ...previous, [item.id]: value }))} onDetailChange={(value) => setPreviewDetails((previous) => ({ ...previous, [item.id]: value }))} />}
                      </Card>
                    </Collapse>
                  </Box>
                </Box>
              </Stack>
              </Collapse>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: 1.5, px: 1 }}>
            <Box sx={{ flex: 1, borderTop: '1px dashed', borderColor: 'divider' }} />
            <Button size="small" variant="outlined" startIcon={<AddCircleIcon />} onClick={() => addAt(index + 1)} sx={{ flexShrink: 0 }}>下に設問を追加</Button>
            <Box sx={{ flex: 1, borderTop: '1px dashed', borderColor: 'divider' }} />
          </Box>
          </Box>
        ))}
        {formItems.length === 0 && <Button variant="outlined" startIcon={<AddCircleIcon />} onClick={() => addAt(0)}>最初の設問を追加</Button>}
      </Stack>
    </Box>
  );
}
