import { constants } from 'node:fs';
import { open, writeFile } from 'node:fs/promises';
import { executeStagingArchiveRole } from './staging-archive-role.mjs';
import { authenticateStagingRole } from './staging-wif.mjs';
import { createArchiveStore } from '@/utils/auditArchive/gcs';

async function readPrivate(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 32 * 1024) throw new Error();
    const bytes = Buffer.alloc(32 * 1024 + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length === bytes.length) throw new Error();
    return JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(bytes.subarray(0, length))) as unknown;
  } finally { await file.close(); }
}

async function main() {
  const [command, policyPath, requestPath, outputPath, ...extra] = process.argv.slice(2);
  if (process.env.AUDIT_STAGING_MANUAL_ENABLED !== 'true' || !policyPath || !requestPath || !outputPath || extra.length) throw new Error();
  if (command === 'publish'
    && (process.env.AUDIT_STAGING_PROTECTED_WRITER !== 'true' || !process.env.SUPABASE_SERVICE_ROLE_KEY)) throw new Error();
  const result = await executeStagingArchiveRole(command, await readPrivate(policyPath), await readPrivate(requestPath), process.env, {
    async connect(role, policy, writable) {
      const { projectId, providers, ref, commit, runNumber, runId, oidcOrigin } = policy;
      const auth = await authenticateStagingRole(role, { projectId, providers, ref, commit, runNumber, runId, oidcOrigin }, process.env);
      return { store: createArchiveStore(policy.bucket, writable, { authClient: auth }), expires: auth.expires };
    },
    async source(destination, origin, deadline) {
      // Only the protected writer runtime has this existing server-only REST contract.
      const { createStagingArchiveSource } = await import('@/utils/auditArchive/source');
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!key || process.env.APP_ENV !== 'staging' || process.env.NEXT_PUBLIC_SUPABASE_URL !== origin
        || process.env.AUDIT_STAGING_PROTECTED_WRITER !== 'true') throw new Error();
      return createStagingArchiveSource(destination, origin, key, deadline);
    },
  });
  await writeFile(outputPath, JSON.stringify(result), { mode:0o600, flag:'wx' });
}

main().catch(() => {
  process.stderr.write('audit_staging_archive_stopped\n');
  process.exitCode = 1;
});
