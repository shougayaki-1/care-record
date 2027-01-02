'use client';

import { useRef, useState } from 'react';
import { Alert, Box, Stack, Typography } from '@mui/material';
import { AppButton } from './AppButton';
import { AppDialog } from './AppDialog';
import { RecordFormDialog } from './RecordFormLayout';
import { AiFilePicker } from './AiFilePicker';
import { ScrollableActions } from './Layout';
import AutoFixHighIcon from '@mui/icons-material/AutoFixHigh';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFile';
import type { FormItem, PromptCandidate } from '@/lib/ai/extractPrompt';
import type { ExtractionResult } from '@/lib/ai/extractSchema';
import { useAsyncRecordAction } from '@/hooks/useAsyncRecordAction';
import { readAiExtractSse } from '@/lib/ai/sseClient';
import { AiInfoPanel } from '@/components/ui/AiInfoPanel';

export type AiImportButtonProps = {
  organizationId: string;
  formTemplate: FormItem[];
  clients: PromptCandidate[];
  helpers: PromptCandidate[];
  onExtracted: (result: ExtractionResult) => void;
  onProcessingChange?: (processing: boolean) => void;
  hasExistingValues?: boolean;
  disabled?: boolean;
};

export function AiImportButton({
  organizationId,
  formTemplate,
  clients,
  helpers,
  onExtracted,
  onProcessingChange,
  hasExistingValues = false,
  disabled = false,
}: AiImportButtonProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeExtraction = useRef<AbortController | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const { pending: loading, error: errorMessage, run, isRunning, clearError } = useAsyncRecordAction(organizationId);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const openWizard = () => {
    setSelectedFile(null);
    clearError();
    setWizardOpen(true);
  };

  const resetWizard = () => {
    setWizardOpen(false);
    setSelectedFile(null);
    clearError();
    setConfirmOpen(false);
  };

  const closeWizard = () => {
    if (!isRunning()) resetWizard();
  };

  const cancelWizard = () => {
    activeExtraction.current?.abort();
    resetWizard();
  };

  const handleFileSelect = (file: File) => {
    setSelectedFile(file);
    clearError();
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileSelect(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file) handleFileSelect(file);
  };

  const handleProcess = () => {
    if (!selectedFile || isRunning()) return;
    if (hasExistingValues) {
      setConfirmOpen(true);
    } else {
      void processFile(selectedFile);
    }
  };

  const handleConfirmContinue = () => {
    setConfirmOpen(false);
    if (selectedFile) void processFile(selectedFile);
  };

  const processFile = async (file: File) => {
    if (isRunning() || activeExtraction.current) return;
    const extraction = new AbortController();
    const { signal } = extraction;
    activeExtraction.current = extraction;
    onProcessingChange?.(true);

    // Free the form even if the transport does not settle when cancelled.
    const cancelled = new Promise<null>((resolve) => {
      signal.addEventListener('abort', () => resolve(null), { once: true });
    });
    const extract = async () => {
      const formData = new FormData();
      formData.append('files[]', file);
      formData.set('formTemplate', JSON.stringify(formTemplate));
      formData.set('clients', JSON.stringify(clients));
      formData.set('helpers', JSON.stringify(helpers));

      const extractUrl = `/api/ai/extract?organizationId=${encodeURIComponent(organizationId)}`;
      const response = await fetch(extractUrl, {
        method: 'POST',
        body: formData,
        signal,
      });
      if (signal.aborted) {
        void response.body?.cancel().catch(() => {});
        return null;
      }
      if (!response.ok || !response.body) {
        const text = await response.text().catch(() => '');
        throw new Error(text || `サーバーエラー (${response.status})`);
      }

      let extracted: ExtractionResult | null = null;
      await readAiExtractSse(response.body, (event) => {
        if (signal.aborted) return;
        if (event.type === 'record' && !extracted) {
          extracted = event.result;
        } else if (event.type === 'error') {
          throw new Error(event.message || 'AIの読み取りに失敗しました');
        }
      });

      if (signal.aborted) return null;
      if (!extracted) throw new Error('AIから結果を受信できませんでした');
      return extracted;
    };

    try {
      const outcome = await run(() => Promise.race([cancelled, extract()]), {
        successMessage: value => value && !signal.aborted ? 'AIの読み取り結果を入力しました。原本と照合してください。' : null,
        errorMessage: 'AIの読み取りに失敗しました。ファイルと入力内容は保持しています。もう一度読み取りを開始してください。',
      });
      if (!outcome.ok || !outcome.value || signal.aborted) return;
      onExtracted(outcome.value);
      setWizardOpen(false);
      setSelectedFile(null);
    } finally {
      activeExtraction.current = null;
      onProcessingChange?.(false);
    }
  };

  return (
    <>
      <ScrollableActions aria-label="AI読み取り" role="group" tabIndex={0}>
        <AppButton intent="secondary" variant="outlined" size="small" startIcon={<AutoFixHighIcon />} onClick={openWizard} disabled={disabled || loading}>
          {hasExistingValues ? 'AIで読み取り（上書き）' : 'AIで読み取り'}
        </AppButton>
      </ScrollableActions>
      <RecordFormDialog
        open={wizardOpen}
        onClose={closeWizard}
        title="AIで記録を読み取る"
        loading={loading}
        actions={<>
          <AppButton intent="secondary" variant="text" size="small" onClick={cancelWizard}>キャンセル</AppButton>
          <AppButton size="small" startIcon={<AutoFixHighIcon />} onClick={handleProcess} disabled={!selectedFile} loading={loading}>
            {loading ? '読み取り中...' : 'AIで読み取る'}
          </AppButton>
        </>}
      >
        <AiInfoPanel variant="dialog" />
        <Box>
          <Typography component="h3" variant="subtitle2" color="text.secondary" fontWeight="bold" gutterBottom>原本ファイル</Typography>
          {selectedFile ? (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }} sx={{ p: 2, bgcolor: 'background.muted' }}>
              <InsertDriveFileIcon color="action" />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{selectedFile.name}</Typography>
                <Typography variant="caption" color="text.secondary">{(selectedFile.size / 1024 / 1024).toFixed(2)} MB</Typography>
              </Box>
            </Stack>
          ) : null}
          <AiFilePicker inputRef={fileInputRef} onChange={handleFileInputChange} onDrop={handleDrop} disabled={loading} buttonLabel={selectedFile ? 'ファイルを変更' : 'ファイルを選択'} />
        </Box>
        {errorMessage && <Alert severity="error" onClose={() => clearError()}>{errorMessage}</Alert>}
      </RecordFormDialog>
      <AppDialog open={confirmOpen} onClose={() => setConfirmOpen(false)} title="確認" actions={<ScrollableActions aria-label="上書き確認操作" role="group" tabIndex={0}>
        <AppButton intent="secondary" variant="text" onClick={() => setConfirmOpen(false)}>キャンセル</AppButton>
        <AppButton onClick={handleConfirmContinue}>続ける</AppButton>
      </ScrollableActions>}>
        <Typography>既存の入力内容が上書きされます。続けますか？</Typography>
      </AppDialog>
    </>
  );
}
