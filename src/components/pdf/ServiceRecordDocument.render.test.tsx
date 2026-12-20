import { resolve } from 'node:path';
import { renderToBuffer } from '@react-pdf/renderer';
import { expect, it, vi } from 'vitest';

import { ServiceRecordDocument, type PdfReportData } from './ServiceRecordDocument';

vi.mock('@react-pdf/renderer', async (importOriginal) => {
  const renderer = await importOriginal<typeof import('@react-pdf/renderer')>();
  const register = renderer.Font.register.bind(renderer.Font);
  // Serve the bundled font bytes from disk instead of a browser's /fonts URL.
  vi.spyOn(renderer.Font, 'register').mockImplementation((font) => register(
    'fonts' in font && font.family === 'NotoSansJP'
      ? { ...font, fonts: font.fonts.map((source) => ({ ...source, src: resolve('public', source.src.slice(1)) })) }
      : font,
  ));
  return renderer;
});

it('renders all 501 same-name, same-time synthetic reports into PDF pages', async () => {
  const reports: PdfReportData[] = Array.from({ length: 501 }, (_, i) => ({
    id: `synthetic-report-${i + 1}`,
    clientName: '同名',
    helperName: '合成職員',
    startAt: '2026-12-20T00:00:00Z',
    endAt: '2026-12-20T01:00:00Z',
    data: {},
    template: [],
  }));

  const output = await renderToBuffer(<ServiceRecordDocument reports={reports} />);
  expect(output.subarray(0, 5).toString()).toBe('%PDF-');
  // The locked renderer emits the page tree as plain PDF dictionaries. Match
  // only the leaf page type, excluding its /Pages container.
  expect(output.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(501);
}, 60_000);
