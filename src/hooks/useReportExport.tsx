'use client';
import { useRef, useState, type ReactElement } from 'react';
import type { DocumentProps } from '@react-pdf/renderer';
import type { PdfReportData } from '@/components/pdf/ServiceRecordDocument';
import { supabase } from '@/lib/supabase';
import { readActionResult, getActionErrorMessage } from '@/utils/actionResult';
import { callGasApi } from '@/app/actions/gas';
import { auditReportExport } from '@/app/actions/reports';
import { updateClientGoogleLink } from '@/app/actions/clients';
import { buildReportsCsv, buildTravelSettlementCsv, getReportData, getReportHelperNames as getExportHelperNames } from '@/utils/reportsExport';
import { assertSameReportManifest, reportListChanged, ReportListRequestError } from '@/utils/reportListData';
import { snapshotExportReports, loadReportValues, loadExportTemplates, loadPdfTemplates, loadGasExportClients, type Report, type ExportReport } from '@/utils/reportExportData';
import { buildGasReportOutput } from '@/utils/reportGasExport';
import { downloadBlob } from '@/utils/downloadBlob';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmProvider';

type ExportRun = {
  signal?: AbortSignal;
  check: () => void;
  wait: <T>(work: () => PromiseLike<T>) => Promise<T>;
};

export function useReportExport({ organizationId, reports, selected, filterShiftId, loadAllReports, verifySelectedReports, getOperationSignal }: {
  organizationId?: string;
  reports: Report[];
  selected: readonly string[];
  filterShiftId: string | null;
  loadAllReports?: (signal?: AbortSignal) => Promise<Report[]>;
  verifySelectedReports?: (pinned: readonly Report[], signal?: AbortSignal) => Promise<void>;
  getOperationSignal?: () => AbortSignal | undefined;
}) {
  const { showToast } = useToast();
  const confirm = useConfirm();
  const busy = useRef(false);
  const [exporting, setExporting] = useState(false);
  const [gasProgress, setGasProgress] = useState<{ total: number; current: number; currentName: string } | null>(null);

  function showFailure(error: unknown, run: ExportRun, message: string) {
    if (run.signal?.aborted) return;
    if (!(error instanceof ReportListRequestError)) console.error(error);
    showToast(error instanceof ReportListRequestError ? error.message : message, 'error');
  }

  // Keep one immutable generation from invocation through confirmation,
  // network calls and final download, including long PDF/ZIP creation.
  async function runExport(operation: (run: ExportRun) => Promise<void>) {
    if (busy.current || !organizationId) return;
    const signal = getOperationSignal?.();
    if (signal?.aborted) return;
    const check = () => signal?.throwIfAborted();
    const wait = async <T,>(work: () => PromiseLike<T>) => {
      check();
      const value = await work();
      check();
      return value;
    };
    const run = { signal, check, wait };
    busy.current = true;
    setExporting(true);
    try { await operation(run); }
    catch (error) { showFailure(error, run, '出力中にエラーが発生しました'); }
    finally { busy.current = false; setExporting(false); }
  }

  async function prepareTargets(run: ExportRun) {
    try {
      run.check();
      if (selected.length === 0 && loadAllReports) {
        return await run.wait(() => loadAllReports(run.signal));
      }
      const snapshot = snapshotExportReports(reports, selected);
      if (selected.length > 0 && (snapshot.length !== selected.length
        || new Set(snapshot.map(({ id }) => id)).size !== selected.length)) throw reportListChanged();
      return snapshot;
    } catch (error) {
      showFailure(error, run, '出力対象を読み込めませんでした。再試行してください。');
      return null;
    }
  }

  async function verifyTargets(pinned: Report[], run: ExportRun, rereadAll: boolean) {
    run.check();
    if (selected.length > 0 && verifySelectedReports) {
      await run.wait(() => verifySelectedReports(pinned, run.signal));
    } else if (rereadAll && loadAllReports) {
      const current = await run.wait(() => loadAllReports(run.signal));
      assertSameReportManifest(pinned, current);
    }
  }

  const handleExportCSV = () => runExport(async (run) => {
    const targetReports = await prepareTargets(run);
    if (!targetReports) return;
    if (targetReports.length === 0) { showToast('出力するデータがありません。', 'warning'); return; }
    if (!(await run.wait(() => confirm({ message: `${targetReports.length}件のデータをエクスポートします。\n差し込み印刷用に全ての項目を列に展開します。よろしいですか？` })))) return;
    try {
      await verifyTargets(targetReports, run, true);
      await run.wait(() => readActionResult(auditReportExport(organizationId!, targetReports.map((report) => report.id), 'csv')));
      const clientIds = Array.from(new Set(targetReports.map(r => r.clients.id)));
      const templates = await run.wait(() => loadExportTemplates(clientIds, run.signal));

      const exportReports = await run.wait(() => loadReportValues(targetReports, run.signal));
      const csvContent = buildReportsCsv(
        exportReports,
        templates,
      );
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      await verifyTargets(targetReports, run, true);
      run.check();
      downloadBlob(blob, `reports_export_${new Date().toISOString().slice(0,10)}.csv`);
    } catch (error) { showFailure(error, run, 'エクスポート中にエラーが発生しました'); }
  });

  const handleExportTravelCosts = () => runExport(async (run) => {
    const targetReports = await prepareTargets(run);
    if (!targetReports) return;
    if (targetReports.length === 0) { showToast('出力するデータがありません。', 'warning'); return; }
    try {
      await verifyTargets(targetReports, run, false);
      const exportReports = await run.wait(() => loadReportValues(targetReports, run.signal));
      const { csv, missingCount, itemCount } = buildTravelSettlementCsv(exportReports);
      if (missingCount > 0) {
        showToast(`${missingCount}件の承認済み記録にスタッフ別交通費がありません。記録を確認してください。`, 'warning');
        return;
      }
      if (itemCount === 0) { showToast('出力できる承認済みの交通費がありません', 'warning'); return; }
      await run.wait(() => readActionResult(auditReportExport(organizationId!, exportReports.filter((report) => report.status === 'approved').map((report) => report.id), 'csv')));
      await verifyTargets(targetReports, run, true);
      run.check();
      downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `travel_settlement_${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (error) { showFailure(error, run, '交通費の出力に失敗しました'); }
  });

  const handleBulkDownloadPDF = () => runExport(async (run) => {
    const targetReports = await prepareTargets(run);
    if (!targetReports) return;
    if (targetReports.length === 0) { showToast('出力するデータがありません', 'warning'); return; }
    const pdfConfirmMsg = targetReports.length > 50
      ? `${targetReports.length}件のPDFを作成します。\n時間がかかる場合があります。`
      : `${targetReports.length}件のPDFを出力しますか？`;
    if (!(await run.wait(() => confirm({ message: pdfConfirmMsg })))) return;

    try {
      await verifyTargets(targetReports, run, true);
      await run.wait(() => readActionResult(auditReportExport(organizationId!, targetReports.map((report) => report.id), 'pdf')));
      const exportReports = await run.wait(() => loadReportValues(targetReports, run.signal));
      const templates = await run.wait(() => loadPdfTemplates(exportReports.map((report) => report.clients.id), run.signal));
      const pdfReports = exportReports.map((report) => {
        const data = getReportData(report);
        if (!data) throw new Error('Export report body is missing');

        const pdfData: PdfReportData = {
          id: report.id,
          clientName: report.clients.name,
          helperName: getExportHelperNames(report),
          startAt: report.start_at, endAt: report.end_at,
          data: data,
          template: templates.get(report.clients.id) ?? [],
        };
        return { reportId: report.id, report, pdfData };
      });

      const validReports = pdfReports.map(({ pdfData }) => pdfData);

      if (filterShiftId) {
        const { downloadReportZip, buildReportFileName } = await run.wait(() => import('@/utils/reportZipExport'));
        const entries = pdfReports
          .map(({ report, pdfData }) => {
            const serviceTypeName = report.segment?.service_type?.name ?? null;
            return {
              data: pdfData,
              fileName: buildReportFileName(report.clients.name, serviceTypeName, report.start_at, report.end_at),
            };
          });
        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        await run.wait(() => downloadReportZip(entries, `サービス提供記録_${dateStr}`, run.signal,
          () => verifyTargets(targetReports, run, true)));
      } else {
        const [{ pdf }, { ServiceRecordDocument }] = await run.wait(() => Promise.all([
          import('@react-pdf/renderer'),
          import('@/components/pdf/ServiceRecordDocument'),
        ]));
        const pdfDocument = <ServiceRecordDocument reports={validReports} /> as ReactElement<DocumentProps>;
        const blob = await run.wait(() => pdf(pdfDocument).toBlob());
        await verifyTargets(targetReports, run, true);
        run.check();
        downloadBlob(blob, `reports_${new Date().toISOString().slice(0,10)}.pdf`);
      }
    } catch (error) { showFailure(error, run, 'PDF作成中にエラーが発生しました'); }
  });

  const handleCreateGasPdf = () => runExport(async (run) => {
    const targetReports = await prepareTargets(run);
    if (!targetReports) return;
    if (targetReports.length === 0) { showToast('出力するデータがありません。', 'warning'); return; }
    let created = 0;
    let awaitingPdf = false;
    async function requestDrive(payload: Parameters<typeof callGasApi>[0]) {
      const data = await run.wait(() => readActionResult(callGasApi(payload).then(result => {
        if (typeof result?.ok !== 'boolean' || (result.ok && 'error' in result)) throw new Error('Invalid Drive response');
        return result;
      })));
      if (data?.status !== 'success') throw new Error('Unconfirmed Drive operation');
      return data;
    }
    try {
      const clientIds = Array.from(new Set(targetReports.map((report) => report.clients.id)));
      const clientsInfo = await run.wait(() => loadGasExportClients(clientIds, run.signal));

      const configured = clientsInfo.filter(client => client.google_template_id?.trim());
      const configuredIds = new Set(configured.map(client => client.id));
      const total = targetReports.filter(report => configuredIds.has(report.clients.id)).length;
      const skipped = targetReports.length - total;
      if (!total) {
        showToast(`テンプレート未設定のため、${skipped}件すべて未作成です。`, 'warning');
        return;
      }

      const templates = await run.wait(() => loadExportTemplates(clientIds, run.signal));
      const schemaMap = new Map(templates.map((template) => [template.client_id, template.schema ?? []]));

      const { data: orgInfo, error: orgError } = await run.wait(() => supabase.from('organizations').select('google_folder_id').eq('id', organizationId!).single());
      if (orgError) throw orgError;
      if (!orgInfo) throw new Error('Export organization is missing');
      const orgFolderId = orgInfo.google_folder_id;
      if (!orgFolderId) { showToast('事業所のGoogleドライブ連携が設定されていません。設定画面から連携を行ってください。', 'warning'); return; }

      const skipNotice = skipped ? `\nテンプレート未設定の${skipped}件は作成されません。` : '';
      if (!(await run.wait(() => confirm({ message: `${total}件の帳票を作成しますか？${skipNotice}\n（Googleドライブに保存されます）` })))) return;
      await verifyTargets(targetReports, run, true);
      setGasProgress({ total, current: 0, currentName: '準備中...' });

      let outputFolderUrl: string | null = null;

      const exportReports = await run.wait(() => loadReportValues(targetReports, run.signal));
      await run.wait(() => readActionResult(auditReportExport(organizationId!, targetReports.map((report) => report.id), 'pdf')));
      // Check after assembling the payload and before the first Drive change.
      // Later already-submitted Drive steps are not a transactional export.
      await verifyTargets(targetReports, run, true);
      const clientGroups: Record<string, ExportReport[]> = {};
      exportReports.forEach((report) => {
          const clientId = report.clients.id;
          if (!clientGroups[clientId]) clientGroups[clientId] = [];
          clientGroups[clientId].push(report);
      });
      const now = new Date();
      const timeStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
      const exportFolderName = `${timeStr}_出力分`;

      for (const client of configured) {
          const reports = clientGroups[client.id];
          if (!reports) continue;
          setGasProgress(prev => ({ ...prev!, currentName: `${client.name}: フォルダ確認中...` }));

          const folderRes = await requestDrive({
              action: 'manage_client_folder',
              organizationId: organizationId!,
              clientId: client.id,
              orgFolderId,
              clientName: client.name,
              currentFolderId: client.google_folder_id
          });

          if (!folderRes.folderId?.trim()) throw new Error('Missing client folder');
          if (folderRes.folderId !== client.google_folder_id) {
              await run.wait(() => readActionResult(updateClientGoogleLink(organizationId!, client.id, { folderId: folderRes.folderId })));
          }
          const clientRootFolderId = folderRes.folderId;

          setGasProgress(prev => ({ ...prev!, currentName: `${client.name}: サブフォルダ作成中...` }));
          const subFolderRes = await requestDrive({
              action: 'create_sub_folder',
              organizationId: organizationId!,
              clientId: client.id,
              parentId: clientRootFolderId,
              folderName: exportFolderName
          });
          const targetFolderId = subFolderRes.folderId;
          if (!targetFolderId?.trim()) throw new Error('Missing output folder');
          const url = subFolderRes.folderUrl ?? '';
          const folderMatch = typeof url === 'string' && url.match(/^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)\/?(?:[?#].*)?$/);
          outputFolderUrl = folderMatch && folderMatch[1] === targetFolderId ? url : null;

          const clientSchema = schemaMap.get(client.id) ?? [];

          for (const report of reports) {
              setGasProgress(prev => ({ ...prev!, currentName: `${client.name}: ${new Date(report.start_at).toLocaleDateString()} の記録を作成中...` }));
              const { data: finalPayload, fileName } = buildGasReportOutput(report, client.name, clientSchema);
              awaitingPdf = true;
              await requestDrive({
                  action: 'create_pdf',
                  organizationId: organizationId!,
                  clientId: client.id,
                  reportId: report.id,
                  folderId: targetFolderId,
                  templateId: client.google_template_id,
                  data: finalPayload,
                  fileName
              });
              awaitingPdf = false;
              created++;
              setGasProgress({ total, current: created, currentName: '' });
          }
      }
      run.check();
      if (created !== total) throw new Error('Incomplete Drive export');
      if (skipped) {
        showToast(`作成済み${created}件、テンプレート未設定で未作成${skipped}件です。`, 'warning');
      } else {
        showToast(`作成が完了しました。Googleドライブに${created}件保存しました。`);
      }
      if (outputFolderUrl) {
        // Opening the optional destination cannot change a confirmed PDF result.
        try { window.open(outputFolderUrl, '_blank', 'noopener,noreferrer'); }
        catch { /* Browser policy may block a new tab. */ }
      }
    } catch (error) {
      if (run.signal?.aborted) return;
      if (created || awaitingPdf) {
        // A lost reply does not prove that Drive failed to write the file.
        const unknown = Number(awaitingPdf);
        showToast(`作成済み${created}件、未作成${targetReports.length - created - unknown}件、結果不明${unknown}件。再作成前にGoogleドライブを確認してください。`, 'error');
      } else {
        showFailure(error, run, getActionErrorMessage(error, 'エラーが発生しました'));
      }
    }
    finally { setGasProgress(null); }
  });

  return { exporting, gasProgress, handleExportCSV, handleExportTravelCosts, handleBulkDownloadPDF, handleCreateGasPdf };
}
