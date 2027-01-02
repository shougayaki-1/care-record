'use client';

import { needsTransitionReadback, transitionReadAccessError, transitionRecoveryMessage } from '@/utils/reportTransitionRecovery';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { McpRemandReason } from '@/components/record/McpRemandReason';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { markRecordBodyVisible } from '@/utils/recordLoadTiming';

import { Alert, Box, Button, Stack, Typography } from '@/components/ui/mui';
import SendIcon from '@mui/icons-material/Send';
import SaveIcon from '@mui/icons-material/Save';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import AssignmentReturnIcon from '@mui/icons-material/AssignmentReturn';
import DeleteIcon from '@mui/icons-material/Delete';

import { AiImportButton, AppButton, AppDialog, PageLayout, RecordFormHeader, RecordFormBody } from '@/components/ui';
import { FormPageSkeleton } from '@/components/ui/PageSkeletons';
import { MonthSplitTabs } from '@/components/record/MonthSplitTabs';
import { RecordDynamicSections } from '@/components/record/RecordDynamicSections';
import { RecordImagePicker } from '@/components/record/RecordImagePicker';
import { RecordMetaForm } from '@/components/record/RecordMetaForm';
import { verifyRecordPrefillTarget } from '@/app/actions/reports';
import { RecordMcpPrefill } from '@/components/record/RecordMcpPrefill';
import { RecordProvenanceNotice } from '@/components/record/RecordProvenanceNotice';
import { ShiftSuggestions } from '@/components/record/ShiftSuggestions';
import { useRecordForm, type RecordReviewSurface } from '@/hooks/useRecordForm';
import { useFeatureFlags } from '@/context/FeatureFlagsContext';
export default function RecordEditor({ review, onReviewBusy, onOpenFullRecord, onReviewActionStart, onReviewActionEnd, externalReviewBusy }: {
  review?: RecordReviewSurface;
  onReviewBusy?: (busy: boolean) => void;
  onOpenFullRecord?: () => void;
  onReviewActionStart?: () => boolean;
  onReviewActionEnd?: () => void;
  externalReviewBusy?: boolean;
} = {}) {
  const saveStatus = useRef<HTMLDivElement>(null);
  const returningToInput = useRef(false);
  const { aiImportEnabled, reportImageRecoveryEnabled } = useFeatureFlags();
  const {
    handleSegmentChange, showToast, currentOrg, clientId, shiftId, segmentId,
    autosaveState, clientName, template, answers, selectableStaffs, staffRoles, serviceTypes,
    unresolvedHelperNames, staffNamesById, actualStaffs, actualServiceTypeId, startDateTime, endDateTime,
    serviceTime, travelTime, travelExpenses, images, imagesLoading, imagesError, retryImages, loadError, retryLoad,
    aiFilledFields, isSpanningMonth, selectedPart, originalShiftTimes,
    currentReportId, currentStatus, isDirty, openCloseDialog, loading, errors, submitting, actionError, actionErrorCause,
    transitionBlocked, transitionReadComplete, transitionError, transitionTargetMatches, readTransitionState, returnFromReadback,
    shiftSuggestions, linkedShifts, linkedShiftsPreview, linkedLoadError, retryLinkedShifts, dismissedSuggestions, shiftSegments, selectedSegmentId,
    dismissShiftSuggestion, setShiftSuggestions, setLinkedShifts,
    setActualServiceTypeId, setActualStaffs, setStartDateTime, setEndDateTime,
    setTravelTime,
    setIsDirty, setOpenCloseDialog,
    formatTimeForLabel, formatSegmentLabel, handlePartChange, handleChange, handleAnswerChange,
    handleServiceTimeChange, handleTravelExpenseChange,
    handleImageUpload, imageUploadReview, imageUploadBlocked, reviewUploadedImages,
    imagePendingAttempt, confirmImageUpload, dismissImageUploadAttempt, imageRecoveryStorageUnavailable,
    invalidSubmission, handleDeleteReport, handleDraftSave, handleSubmit, handlePendingSave,
    handleApprove, handleRemand, handleClose, handleDialogDiscard, handleDialogSaveDraft,
    handleAiExtracted, handleAiProcessingChange, groupedSections, isAdmin, isReadOnly, canDeleteRecord,
    requiresSegmentSelection, aiClients, aiHelpers, handleStaffChange, handleConfirmStaff, mcpPrefillRequested, reviewMcpPrefill, applyMcpPrefill,
  } = useRecordForm({ imageRecoveryEnabled: reportImageRecoveryEnabled, review });
  useLayoutEffect(() => {
    onReviewBusy?.(submitting || transitionBlocked || isDirty || openCloseDialog);
  }, [onReviewBusy, submitting, transitionBlocked, isDirty, openCloseDialog]);
  useLayoutEffect(() => () => onReviewBusy?.(false), [onReviewBusy]);
  useEffect(() => {
    if (loading || loadError != null) return;
    const frame = requestAnimationFrame(markRecordBodyVisible);
    return () => cancelAnimationFrame(frame);
  }, [loading, loadError, currentReportId]);
  const runReview = async (action: () => Promise<void>) => {
    if (!onReviewActionStart?.()) return;
    try { await action(); } finally { onReviewActionEnd?.(); }
  };
  const transitionNotice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (transitionBlocked && transitionError) transitionNotice.current?.focus();
  }, [transitionBlocked, transitionError]);

  if (loadError != null) {
    const accessError = transitionReadAccessError(loadError);
    return <Alert severity="error" action={needsActionRecovery(accessError) ? <RecoveryLogoutButton /> :
      accessError?.code === 'FORBIDDEN' ? undefined : <AppButton variant="text" intent="secondary" onClick={retryLoad}>再試行</AppButton>}>
      {accessError ? transitionRecoveryMessage(accessError) : '記録の読み込みに失敗しました。通信とアクセス権限を確認してください。'}
    </Alert>;
  }
  // Render the wait state inside the page, not as a cached route fallback.
  if (loading) return <FormPageSkeleton />;

  // Do not leave stale editable fields or repeat controls available while the
  // write outcome is unknown. The ordinary record reader rechecks access.
  if (transitionBlocked) return <PageLayout>
    <RecordFormHeader title="記録の状態を確認" onClose={handleClose} actions={null} />
    <RecordFormBody>
      <Stack spacing={2} alignItems="flex-start">
        <Alert severity="warning" ref={transitionNotice} tabIndex={-1} id="transition-notice">
          {!transitionTargetMatches ? '対象が変更されました。元の記録の状態を確認してください。'
            : transitionError ? transitionRecoveryMessage(transitionError)
              : '処理中です。結果が確認できるまで再操作しないでください。'}
        </Alert>
        {needsActionRecovery(transitionError) ? <RecoveryLogoutButton />
          : transitionTargetMatches && needsTransitionReadback(transitionError) && (
            <AppButton intent="secondary" aria-describedby="transition-notice" onClick={readTransitionState}>
              現在の記録を確認
            </AppButton>
          )}
      </Stack>
    </RecordFormBody>
  </PageLayout>;

  // Only the ambiguous transition itself is superseded by the fresh read.
  const visibleActionError = transitionReadComplete && actionErrorCause === transitionError ? null : actionError;
  const resumeInput = () => {
    if (submitting) return;
    returningToInput.current = true;
    setOpenCloseDialog(false);
  };
  const uploadDisabled = !currentReportId || isReadOnly || submitting || imagesLoading || imageUploadBlocked;

  return (
    <PageLayout>
       <RecordFormHeader
            disabled={submitting}
            onClose={handleClose}
            title={review ? <>{clientName} 様・{currentStatus === 'approved' ? '承認済み' : currentStatus === 'remanded' ? '差戻し' : '承認待ち'}</> : currentReportId ? (isAdmin && currentStatus === 'pending' ? '記録の確認・承認' : (currentStatus === 'approved' ? '承認済みの記録' : '記録を修正')) : `${clientName} 様`}
            actions={review ? <>
                {isAdmin && currentReportId && currentStatus === 'pending' && (
                  <>
                    <AppButton loading={submitting} startIcon={<CheckCircleIcon />} onClick={() => void runReview(handleApprove)}
                      disabled={externalReviewBusy || submitting || requiresSegmentSelection || isDirty}>承認</AppButton>
                  </>
                )}
                {isAdmin && currentReportId && currentStatus === 'approved' && (
                    <AppButton loading={submitting} intent="warning" onClick={() => void runReview(handleRemand)}
                      disabled={externalReviewBusy || submitting || requiresSegmentSelection}>承認取消</AppButton>
                )}
                <AppButton intent="secondary" variant="text" onClick={onOpenFullRecord} disabled={externalReviewBusy || submitting || isDirty}>全画面で開く</AppButton>
            </> : (
            <>
                {currentReportId && currentStatus !== 'approved' && canDeleteRecord && (
                    <AppButton aria-label="記録を削除" intent="danger" variant="text" size="small" startIcon={<DeleteIcon />} onClick={handleDeleteReport} disabled={submitting}>削除</AppButton>
                )}

                {isAdmin && currentStatus === 'pending' && <AppButton loading={submitting} variant={isDirty ? 'outlined' : 'contained'} size="small" startIcon={<CheckCircleIcon />} onClick={handleApprove} disabled={submitting || requiresSegmentSelection || isDirty}>承認</AppButton>}
                {isAdmin && currentStatus === 'approved' && <AppButton loading={submitting} variant="outlined" intent="warning" size="small" startIcon={<AssignmentReturnIcon />} onClick={handleRemand} disabled={submitting || requiresSegmentSelection}>承認取消</AppButton>}
                {isAdmin && currentStatus === 'pending' && (
                    <AppButton loading={submitting} variant={isDirty ? 'contained' : 'outlined'} size="small" startIcon={<SaveIcon />} onClick={handlePendingSave} disabled={submitting || requiresSegmentSelection}>
                        変更を保存
                    </AppButton>
                )}
                {!isAdmin && currentStatus === 'pending' && (
                    <AppButton loading={submitting} variant="contained" size="small" startIcon={<SaveIcon />} onClick={handlePendingSave} disabled={submitting || requiresSegmentSelection}>
                        変更を保存
                    </AppButton>
                )}
                {currentStatus !== 'pending' && currentStatus !== 'approved' && (
                    <>
                        <AppButton loading={submitting} variant="outlined" size="small" startIcon={<SaveIcon />} onClick={handleDraftSave} disabled={submitting || requiresSegmentSelection}>下書き</AppButton>
                        <AppButton loading={submitting} variant="contained" size="small" startIcon={<SendIcon />} onClick={event => handleSubmit(event.currentTarget)} disabled={submitting || requiresSegmentSelection} sx={{ fontWeight: 'bold' }}>送信</AppButton>
                    </>
                )}
            </>
            )}
       />

      <RecordFormBody invalidSubmission={invalidSubmission}>
            {transitionReadComplete && (
              <Alert severity="info" action={
                <AppButton intent="secondary" onClick={returnFromReadback} disabled={isDirty || submitting || externalReviewBusy}>元の一覧へ戻る</AppButton>
              }>
                最新の記録を読み込みました。先ほどの操作結果を断定できません。現在の状態を確認してください。
                {isDirty && '元の一覧へ戻るには、変更を保存してください。'}
              </Alert>
            )}
            {visibleActionError && <Alert severity="error" action={needsActionRecovery(actionErrorCause) ? <RecoveryLogoutButton /> : undefined}>{visibleActionError}</Alert>}
            {currentStatus !== 'approved' && (autosaveState !== 'idle' || isDirty) && (
              <Alert ref={saveStatus} tabIndex={-1} role="status" severity={autosaveState === 'error' || autosaveState === 'stopped' ? 'warning' : 'info'}>
                {autosaveState === 'idle' && '最新の入力内容はまだ保存されていません。'}
                {autosaveState === 'saving' && '入力内容を保存中です…'}
                {autosaveState === 'saved' && '最新の入力内容は本人用に自動保存されています。記録の提出とは別です。'}
                {autosaveState === 'error' && '自動保存の結果を確認できません。通信を確認してください。次の入力時に再試行します。'}
                {autosaveState === 'stopped' && '下書きの状態を確認できないため、自動保存を停止しました。画面を閉じずに、保存先と入力内容を確認してください。'}
              </Alert>
            )}
            {mcpPrefillRequested && !review && !isReadOnly && <RecordMcpPrefill
              key={JSON.stringify([currentOrg?.id,clientId,currentReportId,shiftId,segmentId])}
              template={template} answers={answers} review={reviewMcpPrefill} apply={applyMcpPrefill}
              verify={async candidate=>{const result=await readActionResult(verifyRecordPrefillTarget(candidate.organization_id,candidate.client_id,candidate.record_id,candidate.expected_version,candidate.status));if(result.authorized!==true)throw new Error('記録の操作権限を確認できません。');}}
              currentMeta={{startDateTime,endDateTime,serviceTime,travelTime,actualServiceTypeId,actualStaffs,travelExpenses,staffNamesById,staffRoles,serviceTypes}}
              disabled={isDirty||submitting||transitionBlocked||requiresSegmentSelection} />}
            {currentStatus === 'remanded' && currentOrg?.id && currentReportId &&
              <McpRemandReason key={`${currentOrg.id}:${currentReportId}`} organizationId={currentOrg.id} reportId={currentReportId} />}
            {currentOrg?.id && currentReportId && (
              <RecordProvenanceNotice key={`${currentOrg.id}:${currentReportId}`} reportId={currentReportId} />
            )}
            {currentReportId && actualStaffs.some((staff) => !travelExpenses[staff.staff_id]) && <Alert severity="warning">この記録にはスタッフ別の交通費がありません。精算前に確認してください。</Alert>}

            {isSpanningMonth && (
              <MonthSplitTabs
                disabled={Boolean(review) || submitting}
                selectedPart={selectedPart}
                originalShiftTimes={originalShiftTimes}
                formatTimeForLabel={formatTimeForLabel}
                onPartChange={handlePartChange}
              />
            )}

            {shiftId && shiftSegments.length > 1 && !selectedSegmentId && (
                <Alert severity="info" sx={{ mb: 2 }}>
                    このシフトには複数のサービス区間があります。以下から区間を選択して記録を作成してください。
                </Alert>
            )}

            {shiftId && shiftSegments.length > 1 && !currentReportId && (
                <Alert severity={requiresSegmentSelection ? 'info' : 'success'}>
                    <Stack spacing={1}>
                        <Typography variant="subtitle2" fontWeight="bold">
                            記録を作成する区間を選択してください
                        </Typography>
                        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                            {shiftSegments.map((segment, index) => (
                                <Button
                                    disabled={submitting}
                                    aria-pressed={selectedSegmentId === segment.id}
                                    key={segment.id}
                                    size="small"
                                    variant={(selectedSegmentId || segmentId) === segment.id ? 'contained' : 'outlined'}
                                    onClick={() => void handleSegmentChange(segment.id)}
                                >
                                    {formatSegmentLabel(segment, index)}
                                </Button>
                            ))}
                        </Stack>
                    </Stack>
                </Alert>
            )}

            {linkedLoadError != null && <Alert severity="error" action={needsActionRecovery(linkedLoadError) ? <RecoveryLogoutButton /> : <AppButton variant="text" intent="secondary" onClick={retryLinkedShifts}>再試行</AppButton>}>{getActionErrorMessage(linkedLoadError)}</Alert>}
            <ShiftSuggestions
              disabled={Boolean(review) || submitting || linkedShiftsPreview !== null}
              organizationId={currentOrg?.id}
              reportId={currentReportId}
              suggestions={review || linkedShiftsPreview !== null ? [] : shiftSuggestions}
              linkedShifts={linkedShiftsPreview ?? linkedShifts}
              dismissedSuggestions={dismissedSuggestions}
              onDismiss={dismissShiftSuggestion}
              onSuggestionsChange={setShiftSuggestions}
              onLinkedShiftsChange={setLinkedShifts}
              onError={(message) => showToast(message, 'error')}
            />

            {!review && aiImportEnabled && currentStatus !== 'approved' && (
              <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                <AiImportButton
                  organizationId={currentOrg?.id ?? ''}
                  formTemplate={template}
                  clients={aiClients}
                  helpers={aiHelpers}
                  onExtracted={handleAiExtracted}
                  onProcessingChange={handleAiProcessingChange}
                  hasExistingValues={Object.keys(answers).length > 0}
                  disabled={submitting || loading || !currentOrg || requiresSegmentSelection}
                />
              </Box>
            )}

            <RecordMetaForm
              actualServiceTypeId={actualServiceTypeId}
              serviceTypes={serviceTypes}
              unresolvedHelperNames={unresolvedHelperNames}
              staffNamesById={staffNamesById}
              selectableStaffs={selectableStaffs}
              actualStaffs={actualStaffs}
              staffRoles={staffRoles}
              startDateTime={startDateTime}
              endDateTime={endDateTime}
              serviceTime={serviceTime}
              travelTime={travelTime}
              travelExpenses={travelExpenses}
              applyDefaultTravelCosts={!currentReportId}
              errors={errors}
              aiFilledFields={aiFilledFields}
              disabled={Boolean(review) || isReadOnly || submitting || requiresSegmentSelection}
              onServiceTypeChange={(value) => { setActualServiceTypeId(value); setIsDirty(true); }}
              onStaffChange={handleStaffChange}
              onConfirmStaff={handleConfirmStaff}
              onActualStaffsChange={(value) => { setActualStaffs(value); setIsDirty(true); }}
              onStartChange={(value) => handleChange(setStartDateTime, value)}
              onEndChange={(value) => handleChange(setEndDateTime, value)}
              onServiceTimeChange={handleServiceTimeChange}
              onTravelTimeChange={(value) => handleChange(setTravelTime, value)}
              onTravelExpenseChange={handleTravelExpenseChange}
            />

            <RecordDynamicSections
              sections={groupedSections}
              answers={answers}
              errors={errors}
              aiFilledFields={aiFilledFields}
              disabled={Boolean(review) || isReadOnly || submitting || requiresSegmentSelection}
              onAnswerChange={handleAnswerChange}
            />

            <Box sx={{ p: { xs: 2, sm: 3 }, mt: 3, borderRadius: 1 }}>
                <Typography variant="subtitle2" fontWeight="bold" gutterBottom>画像添付</Typography>
                {imagesLoading && <Typography role="status" variant="body2">画像を読み込み中です…</Typography>}
                {imagesError != null && <Alert severity="error" action={needsActionRecovery(imagesError) ? <RecoveryLogoutButton /> : <AppButton variant="text" intent="secondary" onClick={retryImages}>再試行</AppButton>}>画像を読み込めませんでした。</Alert>}
                {imageRecoveryStorageUnavailable && <Alert severity="warning">このタブで保存結果を引き継げないため、画像は送信できません。</Alert>}
                {imagePendingAttempt && (
                    <Alert severity="warning" sx={{ mb: 1 }}>
                      {imagePendingAttempt.state === 'expired'
                        ? 'この画像は確認期限を過ぎました。確定できなかった画像は表示せず、同じ画像は再送しないでください。'
                        : imagePendingAttempt.state === 'unverified'
                          ? 'この画像の保存は確認できていません。同じ画像は再送しないでください。'
                          : '画像の保存結果が未確定です。同じ画像は再送せず、保存結果を確認してください。'}
                      {!reportImageRecoveryEnabled && imagePendingAttempt.state !== 'expired' && (
                        <Typography variant="body2">保存結果の再確認は現在停止中です。</Typography>
                      )}
                      <Stack direction="row" flexWrap="wrap" gap={1}>
                        {reportImageRecoveryEnabled && imagePendingAttempt.state !== 'expired' && (
                          <AppButton variant="text" intent="secondary" onClick={confirmImageUpload} disabled={isReadOnly || submitting}>保存結果を確認</AppButton>
                        )}
                        {imagePendingAttempt.state !== 'waiting' && (
                          <AppButton variant="text" intent="secondary" onClick={dismissImageUploadAttempt} disabled={isReadOnly || submitting}>別の画像を追加する</AppButton>
                        )}
                      </Stack>
                    </Alert>
                )}
                {imageUploadReview && (
                    <Alert
                      severity="warning"
                      sx={{ mb: 1 }}
                      action={!imageUploadReview.galleryRequested
                        ? <AppButton variant="text" intent="secondary" onClick={reviewUploadedImages} disabled={imagesLoading || submitting}>画像一覧を確認</AppButton>
                        : undefined}
                    >
                      画像の保存結果を確認できませんでした。一覧で確認し、同じ画像が見つからない場合にだけ再送を判断してください。
                      {imageUploadReview.count !== null
                        ? `（確認時点の添付：${imageUploadReview.count}件。件数だけでは今回の保存結果は分かりません。）`
                        : '（添付件数も確認できませんでした。）'}
                    </Alert>
                )}
                <Stack direction="row" gap={2} flexWrap="wrap">
                    {images.map((img, index) => (
                        <Box key={img.id} component="img" alt={`添付画像 ${index + 1}`} src={img.url} sx={{ width: 100, height: 100, objectFit: 'cover', borderRadius: '12px' }} />
                    ))}
                    {!review && <RecordImagePicker disabled={uploadDisabled} hasSavedReport={!!currentReportId} onChange={handleImageUpload} />}
                </Stack>
                {!currentReportId && <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>※一度下書き保存すると画像を添付できます</Typography>}
            </Box>

      </RecordFormBody>

      <AppDialog
        open={openCloseDialog}
        loading={submitting}
        onClose={resumeInput}
        onTransitionExited={() => {
          if (!returningToInput.current) return;
          returningToInput.current = false;
          // Let the dialog portal finish its own focus restoration first.
          const status = saveStatus.current;
          requestAnimationFrame(() => {
            if (status?.isConnected && (document.activeElement === document.body ||
                document.activeElement?.closest('[aria-hidden="true"]'))) status.focus();
          });
        }}
        title="入力中の記録を下書き保存しますか？"
        dividers={false}
        actions={<Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ width: '100%', justifyContent: 'flex-end' }}>
          <AppButton variant="text" onClick={resumeInput} disabled={submitting}>入力に戻る</AppButton>
          <AppButton variant="text" intent="danger" onClick={handleDialogDiscard} disabled={submitting}>下書き保存せずに移動</AppButton>
          <AppButton onClick={handleDialogSaveDraft} loading={submitting} autoFocus>下書き保存</AppButton>
        </Stack>}
      >
        {visibleActionError && <Alert severity="error" action={needsActionRecovery(actionErrorCause) ? <RecoveryLogoutButton /> : undefined}>{visibleActionError}</Alert>}
        <Typography role="status">{autosaveState === 'saved'
          ? '最新の入力内容は本人用に自動保存されています。記録の下書き保存とは別です。'
          : '最新の入力内容の保存を確認できていません。保存せず移動すると変更が失われる場合があります。'}</Typography>
      </AppDialog>
    </PageLayout>
  );
}
