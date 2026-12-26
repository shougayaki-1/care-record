import { lstat, opendir, readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const cacheNames = ['node_modules', '.next', 'coverage', 'test-results', 'playwright-report', 'blob-report', 'storybook-static'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const maxManifestBytes = 16 * 1024 * 1024;

async function statOrMissing(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function digestFile(root, name) {
  const path = join(root, name);
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > maxManifestBytes) throw new Error('manifest unavailable');
  return digest(await readFile(path));
}

/** Only manifest identity, not evidence that an installed tree is complete or trustworthy. */
export async function dependencyIdentity(root) {
  try {
    if (await realpath(root) !== resolve(root)) return null;
    const modules = await statOrMissing(join(root, 'node_modules'));
    return {
      package: await digestFile(root, 'package.json'),
      lock: await digestFile(root, 'package-lock.json'),
      modules: !modules ? 'missing' : modules.isSymbolicLink() ? 'shared-link' : modules.isDirectory() ? 'directory' : 'unknown',
    };
  } catch { return null; }
}

/** Pure planning. Runtime and install proof must come from the trusted host, never inferred from directory existence. */
export function chooseDependencyReuse({ target, source, targetRuntime, sourceRuntime, installationVerified,
  sourceQuiescent, targetQuiescent, sameApfsVolume, sharedReadOnly, consumerReadOnly }) {
  const unavailable = { method: 'separate-install-review', reason: 'missing-or-incompatible-evidence' };
  if (!target || !source || target.modules !== 'missing' || source.modules !== 'directory' ||
      typeof target.package !== 'string' || typeof target.lock !== 'string' ||
      !/^[0-9a-f]{64}$/.test(target.package) || !/^[0-9a-f]{64}$/.test(target.lock) ||
      target.package !== source.package || target.lock !== source.lock ||
      !targetRuntime || !sourceRuntime ||
      !['node', 'abi', 'platform', 'arch', 'npm', 'installProfile'].every(key =>
        typeof targetRuntime[key] === 'string' && targetRuntime[key].length > 0 && targetRuntime[key] === sourceRuntime[key]) ||
      installationVerified !== true || sourceQuiescent !== true || targetQuiescent !== true) return unavailable;
  // A clone preserves independent write caches. Sharing is exceptional and requires
  // an independently enforced immutable source AND read-only consumer.
  if (sameApfsVolume === true) return { method: 'apfs-clone-candidate', reason: 'matching-verified-install' };
  if (sharedReadOnly === true && consumerReadOnly === true) return { method: 'read-only-shared-candidate', reason: 'matching-verified-install' };
  return unavailable;
}

export function accumulateStorageSize(previous, info) {
  const safe = value => Number.isSafeInteger(value) && value >= 0;
  if (![previous.bytes, previous.blocks, info.size, info.blocks].every(safe) ||
      !safe(previous.bytes + info.size) || !safe(previous.blocks + info.blocks)) return null;
  return { bytes: previous.bytes + info.size, blocks: previous.blocks + info.blocks };
}

async function boundedSize(path, maxEntries) {
  // Never follow a link or enter another filesystem. For ordinary node_modules
  // .bin links, continue scanning regular entries so the observed total remains
  // useful, but keep complete=false: this is neither an exclusive nor reclaimable total.
  let count = 0, bytes = 0, blocks = 0, skippedLinks = 0, skippedMounts = 0, skippedOther = 0;
  const report = enumerationComplete => ({ count, bytes, blocks, skippedLinks, skippedMounts, skippedOther,
    enumerationComplete, complete: enumerationComplete && skippedLinks === 0 && skippedMounts === 0 && skippedOther === 0 });
  const pending = [path];
  try {
    const root = await lstat(path);
    if (!root.isDirectory() || root.isSymbolicLink() || await realpath(path) !== path) return report(false);
    while (pending.length) {
      if (count >= maxEntries) return report(false);
      const current = pending.pop();
      const info = await lstat(current);
      count++;
      if (info.isSymbolicLink()) { skippedLinks++; continue; }
      if (info.dev !== root.dev) { skippedMounts++; continue; }
      // Reparse points that resolve outside their lexical path are not traversed.
      if (await realpath(current) !== current) { skippedOther++; continue; }
      if (info.isFile()) {
        const total = accumulateStorageSize({ bytes, blocks }, info);
        if (!total) return report(false);
        ({ bytes, blocks } = total);
      } else if (info.isDirectory()) {
        // Stream names rather than allocating a full unbounded directory list.
        const dir = await opendir(current);
        for await (const entry of dir) {
          if (pending.length >= maxEntries - count) return report(false);
          pending.push(join(current, entry.name));
        }
        if (await realpath(current) !== current) return report(false);
      } else { skippedOther++; }
    }
    return report(true);
  } catch { return report(false); }
}

/**
 * Explicit registered worktree list, closed-world for this report only.
 * activity values are supplied by a verified coordinator, default unknown.
 * tracked/dirty/ignored checks use the actual Git status, not name assumptions.
 * The output is never a cleanup allowlist or deletion permission.
 */
export async function inventoryWorkspaceStorage({ worktrees, inspectGit, activity = new Map(), maxEntries = 50_000 }) {
  if (!Array.isArray(worktrees) || !Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 100_000)
    throw new TypeError('invalid inventory input');
  const unique = [...new Set(worktrees.map(path => resolve(path)))];
  const rows = [];
  for (const root of unique) {
    try {
      if (await realpath(root) !== root) throw new Error('symlinked root');
      let git;
      try { git = await inspectGit(root); } catch { git = null; }
      for (const name of cacheNames) {
        const path = join(root, name);
        const info = await statOrMissing(path);
        if (!info) continue;
        const kind = info.isSymbolicLink() ? 'shared-link' : info.isDirectory() ? 'directory' : 'other';
        let linkTarget = null;
        if (kind === 'shared-link') {
          try { linkTarget = await realpath(path); } catch { /* broken/unknown link */ }
        }
        rows.push({ root, name, path, kind, linkTarget,
          status: activity.get(root) === 'quiescent' ? 'coordinator-quiescent' : 'activity-unconfirmed',
          git: git && typeof git.dirty === 'boolean' && Array.isArray(git.tracked) && Array.isArray(git.ignored) ? git : null,
          size: kind === 'directory' ? await boundedSize(path, maxEntries) : null,
        });
      }
    } catch { rows.push({ root, name: null, kind: 'unavailable', status: 'activity-unconfirmed', git: null, size: null }); }
  }
  // Links from registered trees are observable, but external links/processes
  // cannot be excluded. Every directory remains human-review only.
  return rows.map(row => {
    const shared = row.kind === 'directory' && rows.some(other => other.linkTarget &&
      (other.linkTarget === row.path || other.linkTarget.startsWith(row.path + '/')));
    const reasons = [];
    if (row.status !== 'coordinator-quiescent') reasons.push('active-or-unknown');
    if (!row.git || row.git.dirty) reasons.push('dirty-or-git-unknown');
    if (row.git && (row.git.tracked.includes(row.name) || !row.git.ignored.includes(row.name))) reasons.push('tracked-or-ignore-unconfirmed');
    if (row.kind !== 'directory' || shared) reasons.push('shared-link-or-unknown');
    if (!row.size?.complete) reasons.push('size-incomplete');
    const { git, linkTarget, ...safe } = row;
    // Deliberately omit these internal inspection fields from the report.
    void git; void linkTarget;
    return { ...safe, sameInventoryShared: shared, reasons, disposition: reasons.length ? 'preserve' : 'review-only',
      authorization: 'not-granted', resume: row.name === 'node_modules' ? 'verified-compatible-install-required'
        : 'regenerate-only-after-reviewing-evidence' };
  });
}
