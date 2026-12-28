/** A document-local UI lifetime. Not a credential or server authorization.
 * Abort synchronously at an auth boundary, before React can finish unmounting
 * the old subtree. Captured signals never become current again. */
let lifetime = new AbortController();

export function captureWorkspaceSession(): AbortSignal {
  return lifetime.signal;
}

export function invalidateWorkspaceSession(): void {
  lifetime.abort();
  lifetime = new AbortController();
}
