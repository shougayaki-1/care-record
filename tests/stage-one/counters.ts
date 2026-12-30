import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import type { Page, Request } from '@playwright/test';
import type { Mode } from './ledger';

type Reference = { filename: string; exportedName: string };
type ActionMap = Record<string, Reference>;
export function counters(page: Page, mode: Mode) {
  const manifest = JSON.parse(readFileSync('.next/server/server-reference-manifest.json', 'utf8')) as {
    node: ActionMap; edge: ActionMap;
  };
  const actions = { ...manifest.node, ...manifest.edge };
  assert(Object.values(actions).some(a => a.exportedName === 'saveReport'));
  assert(Object.values(actions).some(a => /attendance-v2/i.test(a.filename)));
  const state = { actions: 0, rpcs: 0, counted: 0, missing: 0 };
  function watch(req: Request) {
    const path = new URL(req.url()).pathname;
    if (path.includes('/rest/v1/rpc/') && /attendance_v2/i.test(path)) state.rpcs++;
    if (req.method() !== 'POST') return;
    const id = req.headers()['next-action'];
    if (!id) return;
    const entry = actions[id];
    if (!entry?.filename || !entry.exportedName) state.missing++;
    else if (/attendance[-_/]?v2/i.test(entry.filename + '/' + entry.exportedName)) state.actions++;
    if (entry?.exportedName === 'saveReport') state.counted++;
  }
  page.on('request', watch);
  function read() {
    const lines = readFileSync(process.env.MATRIX_COUNTERS!, 'utf8').trim().split('\n');
    const expected = mode === 'off' ? 'disabled' : 'enabled';
    assert(lines.includes(expected) && !lines.includes(mode === 'off' ? 'enabled' : 'disabled'));
    assert.equal(state.missing, 0);
    return { ...state, rpcs: state.rpcs + lines.filter(line => line === 'attendance').length,
      saves: lines.filter(line => line === 'save').length };
  }
  return { read, close: () => page.off('request', watch) };
}
