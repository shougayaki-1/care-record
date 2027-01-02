import { useState } from 'react';
import { getActionErrorMessage, readActionResult } from '@/utils/actionResult';
import { generateShiftsForMonth, previewShiftsForMonth, deleteShiftsBatch } from '@/app/actions/shift';
import { supabase } from '@/lib/supabase';
import type { ShiftOperationFeedback } from '@/features/shifts/manageTypes';
import type { SyncProgress } from '@/hooks/useCalendarSync';

export type ShiftMonthPreview = Extract<Awaited<ReturnType<typeof previewShiftsForMonth>>, { ok: true }>['data'];
type GenerationReceipt={org:string;month:string;count:number;updated:number;skipped:number;failed:number;sync:'pending'|'completed'|'unconfirmed'};
type FailedGeneration = {
    org: string;
    month: string;
    count: number;
    details: { reason: string; dates: string[] }[];
};
export type ShiftClearMode = 'unmodified' | 'all';

type Options = ShiftOperationFeedback & {
    currentOrg: { id: string } | null;
    targetMonth: string;
    mastersReady: boolean;
    onGenerated: (month: string) => void;
    runUnsyncedSyncLoop: () => Promise<boolean>;
};

/** Preview is read-only. Only the confirmation callback creates the month's shifts. */
export function useShiftMonthOperations({ currentOrg, targetMonth, mastersReady, showToast, onRefresh, onGenerated, runUnsyncedSyncLoop }: Options) {
    const [receipt,setReceipt]=useState<GenerationReceipt|null>(null);
    const [failures, setFailures] = useState<FailedGeneration | null>(null);
    const [writing, setGenerating] = useState(false);
    const [clearDialogOpen, setClearDialogOpen] = useState(false);
    const [clearMode, setClearMode] = useState<ShiftClearMode>('unmodified');
    const [preview, setPreview] = useState<{ org: string; month: string; details: ShiftMonthPreview | null } | null>(null);
    const currentPreview = preview?.org === currentOrg?.id && preview?.month === targetMonth ? preview : null;
    // Invalidate the previous selection before rendering, including when returning
    // to a month later. A late reply can only update its own still-current request.
    if (preview && !currentPreview) setPreview(null);
    const previewDetails = currentPreview?.details ?? null;
    const previewDialogOpen = previewDetails !== null;
    const generating = writing || Boolean(currentPreview && !previewDetails);
    const [syncProgress, setSyncProgress] = useState<SyncProgress | null>(null);

    const handleCalculatePreview = async () => {
        if (!currentOrg || generating) return;
        const request = { org: currentOrg.id, month: targetMonth, details: null };
        setPreview(request);
        try {
            const res = await readActionResult(previewShiftsForMonth(request.org, request.month));
            setPreview(value => value === request ? { ...request, details: res } : value);
        } catch (e) {
            console.error(e);
            setPreview(value => value === request ? null : value);
            showToast(getActionErrorMessage(e, '計算処理に失敗しました'), 'error');
        }
    };

    const executeGenerate = async () => {
        if (!currentOrg || !mastersReady || !currentPreview || !currentPreview.details || generating) return;
        const { org, month } = currentPreview;
        setPreview(null);
        setFailures(null);
        setReceipt(null);
        setGenerating(true);
        try {
            const res = await readActionResult(generateShiftsForMonth(org, month));
            setGenerating(false);
            const committed:GenerationReceipt={org,month,count:res.count,updated:res.updated,skipped:res.skipped,failed:res.failed,sync:'pending'};
            setReceipt(committed);
            onGenerated(month);
            const resultSummary = `新規${res.count}件 / 更新${res.updated}件 / 編集済みスキップ${res.skipped}件 / 失敗${res.failed}件`;
            if (res.failed > 0) {
                setFailures({ org, month, count: res.failed, details: res.failureDetails ?? [] });
                showToast(resultSummary, 'warning');
            } else {
                showToast(`${resultSummary}。続けてGoogleカレンダーへ同期します。`, 'success');
            }
            onRefresh();
            // The generation RPC already committed. Sync is a separate
            // operation; never turn its failure into a generation failure.
            let synced=false;
            try { synced=await runUnsyncedSyncLoop(); } catch { /* state remains pending/unknown */ }
            setReceipt(value=>value===committed?{...committed,sync:synced?'completed':'unconfirmed'}:value);
            onRefresh();
        } catch (error) {
            console.error(error);
            showToast(getActionErrorMessage(error, 'シフトの自動展開に失敗しました。'), 'error');
            setGenerating(false);
        }
    };

    const executeClearMonthShifts = async () => {
        if (!currentOrg) return;
        setClearDialogOpen(false);
        setGenerating(true);

        try {
            const [year, month] = targetMonth.split('-').map(Number);
            const lastDayNum = new Date(year, month, 0).getDate();
            const pad = (n: number) => String(n).padStart(2, '0');
            const startDateISO = new Date(`${year}-${pad(month)}-01T00:00:00+09:00`).toISOString();
            const endDateISO = new Date(`${year}-${pad(month)}-${pad(lastDayNum)}T23:59:59+09:00`).toISOString();

            let query = supabase.from('shifts')
                .select('id, title')
                .eq('organization_id', currentOrg.id)
                .is('deleted_at', null)
                .not('pattern_id', 'is', null)
                .or(`and(start_at.gte.${startDateISO},start_at.lte.${endDateISO})`);
            if (clearMode === 'unmodified') query = query.eq('is_modified', false);

            const { data: targetShifts, error: queryError } = await query;
            if (queryError) throw queryError;

            if (!targetShifts || targetShifts.length === 0) {
                showToast(`${targetMonth}月に消去対象の予定はありませんでした。`, 'info');
                setGenerating(false);
                return;
            }

            setGenerating(false);
            const total = targetShifts.length;
            setSyncProgress({ total, current: 0, currentName: '一括消去を開始中...' });

            const shiftIds = targetShifts.map(s => s.id);
            const CHUNK = 20;
            let deleted = 0, failed = 0;

            for (let i = 0; i < shiftIds.length; i += CHUNK) {
                const chunk = shiftIds.slice(i, i + CHUNK);
                const res = await readActionResult(deleteShiftsBatch(currentOrg.id, chunk));
                deleted += res.deleted;
                failed += res.failed;
                setSyncProgress({ total, current: Math.min(total, deleted), currentName: `${Math.min(total, deleted)} / ${total} 件 処理済み` });
            }

            setSyncProgress(null);

            if (failed > 0) {
                showToast(`${deleted} 件を削除しました。${failed} 件はGoogleカレンダーへの反映に失敗しました。連携を確認して同期修復を実行してください。`, 'warning');
            } else {
                showToast(`${targetMonth}月のシフトを ${deleted} 件削除しました。`, 'success');
            }
            onRefresh();
        } catch (error) {
            console.error('Clear Deployed Shifts Error:', error);
            showToast(getActionErrorMessage(error, '消去処理中にエラーが発生しました。'), 'error');
            setGenerating(false);
            setSyncProgress(null);
        }
    };

    return {
        generationReceipt: receipt?.org===currentOrg?.id && receipt?.month===targetMonth?receipt:null,
        dismissGenerationReceipt:()=>setReceipt(null),
        generationFailures: failures && failures.org === currentOrg?.id && failures.month === targetMonth ? failures : null,
        dismissGenerationFailures: () => setFailures(null),
        generating, syncProgress, clearDialogOpen, previewDialogOpen, clearMode, previewDetails,
        setClearMode, closeClear: () => setClearDialogOpen(false), closePreview: () => setPreview(null),
        openClear: () => { setClearMode('unmodified'); setClearDialogOpen(true); },
        handleCalculatePreview, executeGenerate, executeClearMonthShifts,
    };
}
