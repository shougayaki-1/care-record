import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compileFunction } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

function readWorkspaceHandler() {
  const source = ts.createSourceFile(
    'index.ts',
    readFileSync(new URL('../../supabase/functions/care-record-mcp/index.ts', import.meta.url), 'utf8'),
    ts.ScriptTarget.ESNext,
    true,
  );
  const matches = [];
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'registerTool' && node.arguments[0]
      && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'list_workspaces') {
      matches.push(node.arguments[2]);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.equal(matches.length, 1, 'expected one list_workspaces registration');
  assert.ok(matches[0] && ts.isArrowFunction(matches[0]), 'expected an inline list_workspaces callback');

  // Compile the tracked callback, not the SDK or the server bootstrap.
  const { outputText } = ts.transpileModule(`const callback = ${matches[0].getText(source)};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  });
  return compileFunction(`${outputText}\nreturn callback;`, ['supabase', 'observeMcpTool', 'connectionError', 'z']);
}

const alpha = { id: '00000000-0000-4000-8000-000000000001', name: '合成事業所 A' };
const beta = { id: '00000000-0000-4000-8000-000000000002', name: '合成事業所 B' };
const fixtures = [
  ['multiple offices use only the public fields and preserve order', [{ ...beta, extra: 'synthetic' }, alpha], [beta, alpha]],
  ['zero offices returns an empty array', [], []],
  ['nullable RPC data normalizes to an empty array', null, []],
];
const createHandler = readWorkspaceHandler();

for (const [label, data, workspaces] of fixtures) {
  test(`list_workspaces: ${label}`, async () => {
    const rpcCalls = [];
    const observedTools = [];
    const supabase = {
      async rpc(...args) {
        rpcCalls.push(args);
        return { data, error: null };
      },
    };
    const handler = createHandler(supabase, (tool, run) => {
      observedTools.push(tool);
      return run();
    }, undefined, z);

    const result = await handler({});
    assert.deepEqual(rpcCalls, [['list_mcp_workspaces']]);
    assert.deepEqual(observedTools, ['list_workspaces']);
    assert.equal(result.isError ?? false, false);
    assert.deepEqual(result.structuredContent, { workspaces });
    assert.equal(result.content.length, 1);
    assert.equal(result.content[0].type, 'text');
    assert.deepEqual(JSON.parse(result.content[0].text), { workspaces });
  });
}

test('list_workspaces: an RPC failure never masquerades as an empty list, and a later call can recover', async () => {
  const connectionError = '合成の公開接続エラー';
  const rpcCalls = [];
  const supabase = {
    async rpc(...args) {
      rpcCalls.push(args);
      return rpcCalls.length === 1
        ? { data: [alpha], error: new Error('synthetic_internal_diagnostic') }
        : { data: [beta], error: null };
    },
  };
  const handler = createHandler(supabase, (_tool, run) => run(), connectionError, z);

  await assert.rejects(handler({}), { message: connectionError });
  assert.deepEqual(rpcCalls, [['list_mcp_workspaces']], 'a lookup failure must not retry implicitly');

  const result = await handler({});
  assert.deepEqual(rpcCalls, [['list_mcp_workspaces'], ['list_mcp_workspaces']]);
  assert.deepEqual(result.structuredContent, { workspaces: [beta] });
  assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify({ workspaces: [beta] }) }]);
});
