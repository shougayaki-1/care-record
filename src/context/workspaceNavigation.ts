// A workspace switch must discard the previous route's tenant-scoped state.
export function navigateWorkspace(path: string): void {
  window.location.href = path;
}
