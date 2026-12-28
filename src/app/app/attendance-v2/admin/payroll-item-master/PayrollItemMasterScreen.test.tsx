import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { PayrollItemMasterScreen } from './PayrollItemMasterScreen';
import type { PayrollItemMasterView } from './payrollItemMasterWeb';

const screen = (roundingMode: PayrollItemMasterView['roundingMode']) => {
  const view: PayrollItemMasterView = {
    caseId: 'a0000000-0000-4000-8000-000000000004', stage: 'selected', workerLabel: '合成職員',
    from: '2027-02-01', until: '2027-03-01', replacesPrior: false, expiresAt: null,
    roundingMode, canConfirm: false, items: [{
      label: '合成基本給', kind: 'base-pay', valuationUnit: 'hour', basisTreatment: 'include',
      creditTreatment: 'none', stackingMode: 'not-applicable', stackingOrder: null, stackingGroupOrdinal: null,
    }],
  };
  return renderToStaticMarkup(<ThemeProvider theme={theme}><PayrollItemMasterScreen view={view}/></ThemeProvider>);
};

describe('terminal amount policy on a selected master', () => {
  it('distinguishes the confirmed monthly ceiling from both prior modes without an action or raw policy ID', () => {
    const html = screen('confirmed-final-yen-ceiling');
    expect(html).toContain('月の総支給額（経費を除く）の1円未満の端数を最後に1回だけ切り上げます');
    expect(html).toContain('勤務時間は丸めません');
    expect(html).not.toContain('confirmed-final-yen-ceiling');
    expect(html).not.toContain('<form');
    expect(screen('none')).toContain('無丸め');
    expect(screen('documented-final-held')).toContain('規程参照あり（適用保留）');
  });
});
