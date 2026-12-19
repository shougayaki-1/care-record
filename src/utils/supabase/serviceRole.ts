import 'server-only';

import { createStagingAuditPageAdminClient, supabaseAdmin } from './auth';

// Purpose-specific entry points make every service-role use reviewable. The
// underlying client is never imported directly outside auth.ts and this file.
export const serviceRoleForAuthManagement = () => supabaseAdmin;
export const serviceRoleForBackup = () => supabaseAdmin;
export const serviceRoleForIncidentResponse = () => supabaseAdmin;
export const serviceRoleForPlatformMetadata = () => supabaseAdmin;
export const serviceRoleForAuditPreservation = () => supabaseAdmin;
export const serviceRoleForStagingAuditPage = () => createStagingAuditPageAdminClient();
export const serviceRoleForLoginSecurity = () => supabaseAdmin;
export const serviceRoleForOAuthNonce = () => supabaseAdmin;
export const serviceRoleForServerSessions = () => supabaseAdmin;
export const serviceRoleForRetentionDryRun = () => supabaseAdmin;
export const serviceRoleForStepupReauth = () => supabaseAdmin;
