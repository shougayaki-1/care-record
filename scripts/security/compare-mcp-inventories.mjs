import { isDeepStrictEqual } from 'node:util';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateToolContract } from './check-mcp-contract.mjs';

const maxBytes = 1_000_000;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validLabel = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);

/**
 * Compare captured public tool metadata; this program does not access MCP or
 * verify that the labels actually came from the same deployment and scope.
 * Deliberately omit raw input, foreign tool names and schema values from output.
 */
export function compareMcpInventories(input) {
  const { reference, observed } = input ?? {};
  const inventory = snapshot => {
    if (!isObject(snapshot) || !Array.isArray(snapshot.tools) || snapshot.tools.length > 200
      || Object.hasOwn(snapshot, 'nextCursor')) throw new Error('invalid_inventory');
    const byName = new Map();
    for (const item of snapshot.tools) {
      if (!isObject(item) || !validLabel(item.name) || byName.has(item.name)) {
        throw new Error('invalid_inventory');
      }
      byName.set(item.name, item);
    }
    return byName;
  };
  const expected = inventory(reference);
  const seen = inventory(observed);
  // Do not compare against an incomplete or stale reference from a client.
  try { validateToolContract(reference.tools); }
  catch { throw new Error('invalid_reference_contract'); }

  const counts = { referenceCount: expected.size, observedCount: seen.size };
  if (['deployment', 'scope'].some(key => !validLabel(reference[key])
      || reference[key] !== observed[key])) {
    return { status: 'not_comparable', ...counts, reason: 'deployment_or_scope_unconfirmed' };
  }

  const missing = [];
  const differentMetadata = [];
  const unavailableMetadata = [];
  for (const [name, tool] of expected) {
    const actual = seen.get(name);
    if (!actual) {
      missing.push(name);
      continue;
    }
    const fields = ['inputSchema', 'annotations'];
    const expectedResource = tool._meta?.ui?.resourceUri;
    const actualResource = actual._meta?.ui?.resourceUri ?? actual._meta?.['ui/resourceUri'];
    const resourceDiffers = expectedResource !== undefined && actualResource !== undefined && actualResource !== expectedResource;
    const resourceUnavailable = expectedResource !== undefined && actualResource === undefined;
    if (resourceDiffers || fields.some(field => isObject(actual[field]) && !isDeepStrictEqual(tool[field], actual[field]))) {
      differentMetadata.push(name);
    }
    if (resourceUnavailable || fields.some(field => !isObject(actual[field]))) unavailableMetadata.push(name);
  }
  const extraCount = [...seen.keys()].filter(name => !expected.has(name)).length;
  const status = missing.length || differentMetadata.length || extraCount ? 'different'
    : unavailableMetadata.length ? 'names_only' : 'matched';
  return {
    status, ...counts, missing: missing.sort(), extraCount,
    differentMetadata: differentMetadata.sort(), unavailableMetadata: unavailableMetadata.sort(),
  };
}

async function runCli() {
  if (process.argv.length !== 2) throw new Error('invalid_arguments');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  let input;
  try {
    for await (const chunk of process.stdin) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) throw new Error('inventory_too_large');
      text += decoder.decode(chunk, { stream: true });
    }
    text += decoder.decode();
    input = JSON.parse(text);
  } catch (error) {
    if (error.message === 'inventory_too_large') throw error;
    throw new Error('invalid_json');
  }
  const result = compareMcpInventories(input);
  process.stdout.write(JSON.stringify(result) + '\n');
  if (result.status !== 'matched') process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli().catch(error => {
    const codes = new Set(['invalid_arguments', 'inventory_too_large', 'invalid_json',
      'invalid_inventory', 'invalid_reference_contract']);
    const code = codes.has(error.message) ? error.message : 'comparison_failed';
    process.stderr.write('MCP inventory: ' + code + '\n');
    process.exitCode = 2;
  });
}
