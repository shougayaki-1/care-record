import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import { describe, expect, it, vi } from 'vitest';
import template from '../../../supabase/functions/_shared/default-form-template.json';
import { prepareImportCandidate, type CandidateInput } from '../../../supabase/functions/_shared/prepare-import-candidate';

const fakeOrg = '00000000-0000-4000-8000-000000000001';
const fakeCandidate = '00000000-0000-4000-8000-000000000002';
const fakeAppOrigin = 'https://preview.example.invalid';
const toolName = 'submit_record_candidate';
type CandidateArgs = {
  organization_id: string;
  source_file_name?: string;
  record: CandidateInput;
  send_anyway: boolean;
};
type Rpc = (name: string, params?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
type CandidateResult = {
  structuredContent: { status: string; [key: string]: unknown };
  content: { type: string; text: string }[];
};

function registeredCallback() {
  const file = new URL('../../../supabase/functions/care-record-mcp/index.ts', import.meta.url);
  const source = ts.createSourceFile('index.ts', readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const matches: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'registerTool' && node.arguments.length === 3
      && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === toolName) {
      matches.push(node.arguments[2]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const [callback] = matches;
  if (matches.length !== 1 || !callback || !ts.isArrowFunction(callback)) {
    throw new Error('Expected exactly one inline single-candidate callback');
  }
  // Evaluate only the tracked callback and its membership dependencies, without starting the Edge server.
  const dependencies = source.statements.filter(statement =>
    (ts.isFunctionDeclaration(statement) && ['readFormDependency', 'requireImportWorkspace'].includes(statement.name?.text ?? ''))
    || (ts.isVariableStatement(statement) && statement.declarationList.declarations.some(
      declaration => ts.isIdentifier(declaration.name) && declaration.name.text === 'formWorkspaces',
    )),
  ).map(statement => statement.getText(source)).join('\n');
  const { outputText } = ts.transpileModule(`${dependencies}\nconst candidateCallback = ${callback.getText(source)};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  });
  return compileFunction(`${outputText}\nreturn candidateCallback;`, [
    'supabase', 'observeMcpTool', 'prepareImportCandidate', 'template', 'appOrigin', 'connectionError', 'uuid', 'z',
  ]);
}

function handlerWith(rpc: Rpc, appOrigin?: string) {
  const observe = vi.fn(async (_tool: string, run: () => Promise<CandidateResult>) => run());
  const handler = registeredCallback()(
    { rpc }, observe, prepareImportCandidate, template, appOrigin, 'synthetic RPC error', z.uuid(), z,
  ) as (args: CandidateArgs) => Promise<CandidateResult>;
  return { handler, observe };
}

function record(overrides: Partial<CandidateInput['meta']> = {}): CandidateInput {
  return {
    meta: {
      date: '2026-12-12', start_at: '09:15', end_at: '10:30',
      client_name: '合成利用者', helper_names: ['合成職員'], ...overrides,
    },
    values: {},
    confidence: 'high',
    warnings: [],
  };
}

describe('MCP single record import candidate confirmation', () => {
  it('asks the user about an unclear field without saving a candidate', async () => {
    const rpc = vi.fn<Rpc>().mockResolvedValueOnce({ data: [{ id: fakeOrg, name: '合成事業所' }], error: null });
    const { handler, observe } = handlerWith(rpc, fakeAppOrigin);

    const result = await handler({
      organization_id: fakeOrg, record: record({ client_name: null }), send_anyway: false,
    });

    expect(rpc.mock.calls).toEqual([['list_mcp_workspaces']]);
    expect(observe).toHaveBeenCalledExactlyOnceWith(toolName, expect.any(Function));
    expect(result.structuredContent.status).toBe('needs_clarification');
    expect(result.structuredContent.questions).toEqual([
      expect.objectContaining({ field_id: 'client_name', allow_free_text: true }),
    ]);
    expect(result.structuredContent).not.toHaveProperty('candidate_id');
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  });

  it('saves an explicitly confirmed incomplete candidate once without inventing missing values', async () => {
    const rpc = vi.fn<Rpc>().mockResolvedValueOnce({ data: fakeCandidate, error: null });
    const { handler } = handlerWith(rpc);
    const incomplete = { ...record({ client_name: null }), warnings: ['利用者名は判読不能'] };

    const result = await handler({
      organization_id: fakeOrg, record: incomplete, send_anyway: true,
    });

    expect(rpc.mock.calls).toEqual([['submit_mcp_candidate', {
      p_organization_id: fakeOrg, p_source_file_name: '',
      p_payload: expect.objectContaining({
        meta: expect.objectContaining({ client_name: null, client_id_candidate: null }),
        warnings: expect.arrayContaining(incomplete.warnings),
      }),
    }]]);
    expect(result.structuredContent).toMatchObject({
      status: 'submitted', candidate_id: fakeCandidate, review_url: null,
    });
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  });

  it.each([{ candidate_id: fakeCandidate }, 'not-a-candidate-id', null])(
    'does not claim submission or retry when the candidate RPC does not return a UUID',
    async (data) => {
      const rpc = vi.fn<Rpc>().mockResolvedValueOnce({ data, error: null });
      const { handler } = handlerWith(rpc);

      await expect(handler({ organization_id: fakeOrg, record: record(), send_anyway: false }))
        .rejects.toThrow('再送信する前に');
      expect(rpc).toHaveBeenCalledTimes(1);
    },
  );

  it('asks for a history check rather than retrying when submission loses the reply', async () => {
    const rpc = vi.fn<Rpc>().mockRejectedValueOnce(new Error('synthetic upstream details'));
    const { handler } = handlerWith(rpc);

    await expect(handler({ organization_id: fakeOrg, record: record(), send_anyway: true }))
      .rejects.toThrow('送信結果を確認できませんでした。再送信する前に');
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('never claims submission when the RPC returns an error alongside an ID', async () => {
    const rpc = vi.fn<Rpc>().mockResolvedValueOnce({ data: fakeCandidate, error: { message: 'synthetic RPC details' } });
    const { handler } = handlerWith(rpc);

    await expect(handler({ organization_id: fakeOrg, record: record(), send_anyway: false }))
      .rejects.toThrow('再送信する前に');
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('sends a complete form to the candidate RPC once and returns a review link', async () => {
    const rpc = vi.fn<Rpc>().mockResolvedValueOnce({ data: fakeCandidate, error: null });
    const { handler } = handlerWith(rpc, fakeAppOrigin);

    const result = await handler({
      organization_id: fakeOrg, source_file_name: 'synthetic.pdf', record: record(), send_anyway: false,
    });

    expect(rpc.mock.calls).toEqual([['submit_mcp_candidate', {
      p_organization_id: fakeOrg, p_source_file_name: 'synthetic.pdf',
      p_payload: {
        meta: {
          date: '2026-12-12', start_at: '09:15', end_at: '10:30',
          client_name: '合成利用者', helper_names: ['合成職員'],
          client_id_candidate: null, helper_id_candidates: [], travel_time_hours: null,
        },
        values: {}, confidence: 'high', warnings: [],
      },
    }]]);
    expect(result.structuredContent).toMatchObject({
      status: 'submitted', candidate_id: fakeCandidate, review_url: `${fakeAppOrigin}/app/ai-candidates`,
    });
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  });
});
