import React from 'react';
import { z } from 'zod';
import { downloadBlob } from '@/utils/downloadBlob';
import type { DocumentProps } from '@react-pdf/renderer';
import JSZip from 'jszip';
import type { PdfReportData } from '@/components/pdf/ServiceRecordDocument';

type PdfEntry = {
  data: PdfReportData;
};

export async function downloadReportZip(
  entries: PdfEntry[], exportedAt: Date, signal?: AbortSignal, beforeDownload?: () => Promise<void>,
): Promise<void> {
  signal?.throwIfAborted();
  if (entries.length === 0) return;

  const [{ pdf }, { ServiceRecordDocument }] = await Promise.all([
    import('@react-pdf/renderer'),
    import('@/components/pdf/ServiceRecordDocument'),
  ]);
  signal?.throwIfAborted();
  const names = uniqueReportZipNames(entries.map(({ data }) => buildReportFileName(data)));

  if (entries.length === 1) {
    const document = React.createElement(ServiceRecordDocument, { reports: [entries[0].data] }) as React.ReactElement<DocumentProps>;
    const blob = await pdf(document).toBlob();
    signal?.throwIfAborted();
    if (beforeDownload) await beforeDownload();
    signal?.throwIfAborted();
    downloadBlob(blob, names[0]);
    return;
  }

  const zip = new JSZip();
  for (const [index, entry] of entries.entries()) {
    signal?.throwIfAborted();
    const document = React.createElement(ServiceRecordDocument, { reports: [entry.data] }) as React.ReactElement<DocumentProps>;
    const blob = await pdf(document).toBlob();
    signal?.throwIfAborted();
    zip.file(names[index], blob);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  signal?.throwIfAborted();
  if (beforeDownload) await beforeDownload();
  signal?.throwIfAborted();
  const date = jstStamp(exportedAt)?.date;
  downloadBlob(zipBlob, date ? `サービス提供記録_${date}.zip` : 'サービス提供記録.zip');
}

function flatReportFileName(name: string): string {
  // Client and service labels are user-facing text, not ZIP paths.
  let flat = '';
  for (const character of name) {
    const code = character.charCodeAt(0);
    flat += code < 32 || code === 127 || /[<>:"/\\|?*]/.test(character) ? '_' : character;
  }
  // Windows reserves these device stems even with a file extension.
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?: *\.|$)/i.test(flat)) flat = `_${flat}`;
  return flat;
}

export function uniqueReportZipNames(names: readonly string[]): string[] {
  const flatNames = names.map(flatReportFileName);
  // Keep the displayed text unchanged when possible, but do not depend on
  // the extraction filesystem distinguishing case or Unicode composition.
  const key = (name: string) => name.normalize('NFC').toLowerCase();
  const reserved = new Set(flatNames.map(key));
  const assigned = new Set<string>();
  return flatNames.map((name) => {
    let unique = name;
    if (assigned.has(key(unique))) {
      const suffix = name.toLowerCase().endsWith('.pdf') ? name.slice(-4) : '';
      const base = suffix ? name.slice(0, -suffix.length) : name;
      let duplicate = 2;
      do { unique = `${base}_${duplicate++}${suffix}`; } while (reserved.has(key(unique)) || assigned.has(key(unique)));
    }
    assigned.add(key(unique));
    return unique;
  });
}

const timestamp = z.iso.datetime({ offset: true });

function jstStamp(date: Date) {
  const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  if (!Number.isFinite(jst.getTime())) return null;
  const iso = jst.toISOString();
  return { date: iso.slice(0, 10).replaceAll('-', ''), time: iso.slice(11, 16).replace(':', '') };
}

// Keep names independent of all labels and identifiers, even for single PDFs.
function buildReportFileName({ startAt, endAt }: PdfReportData): string {
  const start = timestamp.safeParse(startAt).success && jstStamp(new Date(startAt));
  const end = timestamp.safeParse(endAt).success && jstStamp(new Date(endAt));
  if (!start || !end) return 'サービス提供記録.pdf';
  const until = start.date === end.date ? end.time : `${end.date}_${end.time}`;
  return `サービス提供記録_${start.date}_${start.time}-${until}.pdf`;
}
