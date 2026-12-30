import { test } from 'node:test';
import { registerPayrollEvidenceChecks } from '../../src/features/attendance-v2/payroll-evidence/__tests__/payrollEvidenceCases.ts';

registerPayrollEvidenceChecks(test);
