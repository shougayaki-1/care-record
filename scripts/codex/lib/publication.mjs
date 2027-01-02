export function deploymentDisabled(config, branch) {
  const enabled = config?.git?.deploymentEnabled;
  if (enabled === false) return true;
  if (!enabled || typeof enabled !== 'object' || Array.isArray(enabled)) return false;
  // Match the exact approved main-only policy, not arbitrary globs. Vercel
  // enables a branch if any matching rule is true.
  const keys = Object.keys(enabled);
  if (keys.length === 2 && enabled['**'] === false && enabled.main === true) {
    return typeof branch === 'string' && branch.length > 0 && branch !== 'main';
  }
  // Historical worktrees may still use the old exact-name denylist.
  // Fail closed if a true or unknown rule might override the exclusion.
  return keys.every(key => /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(key) && enabled[key] === false)
    && enabled[branch] === false;
}

// Permit only disabling the current branch, with every other setting unchanged.
export function branchSuppressionOnly(before, after, branch) {
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return false;
  const expected = structuredClone(before);
  expected.git ??= {};
  expected.git.deploymentEnabled ??= {};
  if (typeof expected.git.deploymentEnabled !== 'object' || Array.isArray(expected.git.deploymentEnabled)) return false;
  // Main-only policy needs no branch-specific edits.
  if (expected.git.deploymentEnabled['**'] === false) return false;
  expected.git.deploymentEnabled[branch] = false;
  return JSON.stringify(expected) === JSON.stringify(after);
}

export class PublicationSafetyError extends Error {
  constructor() {
    super('Branch deployment must be disabled before automatic publication');
    this.reason = 'branch_deployment_not_disabled';
  }
}
