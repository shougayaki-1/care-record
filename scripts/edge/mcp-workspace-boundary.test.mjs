import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compileFunction } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import { observeMcpTool } from '../../supabase/functions/_shared/mcp-observability.ts';

const source = ts.createSourceFile(
  'index.ts',
  readFileSync(new URL('../../supabase/functions/care-record-mcp/index.ts', import.meta.url), 'utf8'),
  ts.ScriptTarget.ESNext,
  true,
);
const callbacks = [];
const errors = [];
function visit(node) {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
    && node.expression.name.text === 'registerTool' && node.arguments[0]
    && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'list_workspaces') {
    callbacks.push(node.arguments[2]);
  }
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)
    && node.name.text === 'connectionError' && node.initializer && ts.isStringLiteral(node.initializer)) {
    errors.push(node.initializer.text);
  }
  ts.forEachChild(node, visit);
}
visit(source);
assert.equal(callbacks.length, 1);
assert.ok(ts.isArrowFunction(callbacks[0]));
assert.equal(errors.length, 1);
const { outputText } = ts.transpileModule(`const callback = ${callbacks[0].getText(source)};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
});
const createHandler = compileFunction(`${outputText}\nreturn callback;`, ['supabase', 'observeMcpTool', 'connectionError', 'z']);
const workspace = { id: '00000000-0000-4000-8000-000000000001', name: '合成事業所' };

for (const [label, run] of [
  ['throwing transport', () => { throw new Error('synthetic transport detail'); }],
  ['missing data key', () => ({ error: null })],
  ['not an array', () => ({ data: { ...workspace }, error: null })],
  ['invalid row after a valid row', () => ({ data: [workspace, { id: 'synthetic', name: null }], error: null })],
]) {
  test(`list_workspaces gives one fixed error and no partial result: ${label}`, async () => {
    const observed = [];
    const calls = [];
    const supabase = { async rpc(...args) { calls.push(args); return calls.length === 1 ? run() : { data: [workspace], error: null }; } };
    const handler = createHandler(supabase, (tool, operation) => observeMcpTool(tool, operation, {
      now: () => 0, traceId: () => 'fixture-trace', emit: line => observed.push(JSON.parse(line)),
    }), errors[0], z);
    await assert.rejects(handler({}), { message: '処理できませんでした。接続状態を確認し、必要なら再接続してください。' });
    assert.deepEqual(calls, [['list_mcp_workspaces']], 'a failed call never retries');
    const result = await handler({});
    assert.deepEqual(calls, [['list_mcp_workspaces'], ['list_mcp_workspaces']]);
    assert.deepEqual(result.structuredContent, { workspaces: [workspace] });
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    assert.deepEqual(observed.map(event => event.outcome), ['error', 'success']);
    assert.ok(observed.every(event => Object.keys(event).sort().join(',') === 'duration_ms,event,outcome,tool,trace_id'));
  });
}
