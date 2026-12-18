import 'server-only';

import { parseDeploymentEnv } from './schema';

let cachedEnv: ReturnType<typeof parseDeploymentEnv> | undefined;

export function getDeploymentEnv() {
  cachedEnv ??= parseDeploymentEnv(process.env);
  return cachedEnv;
}

export function validateDeploymentEnv(): void {
  getDeploymentEnv();
}

export function isAiImportEnabled(): boolean {
  return getDeploymentEnv().AI_IMPORT_ENABLED;
}

export function areExternalIntegrationsEnabled(): boolean {
  return getDeploymentEnv().EXTERNAL_INTEGRATIONS_ENABLED;
}

/** Independent of the already deployed writer; leave off before the new SQL. */
export function isReportImageRecoveryEnabled(): boolean {
  return process.env.CARE_REPORT_IMAGE_WRITER_ENABLED === 'true'
    && process.env.CARE_REPORT_IMAGE_RECOVERY_ENABLED === 'true';
}
