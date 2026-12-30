import { describe, it } from 'vitest';
import { registerPayrollEvidenceChecks } from './__tests__/payrollEvidenceCases';

describe('fixed read-only evidence in the payroll preview', () => registerPayrollEvidenceChecks(it));
