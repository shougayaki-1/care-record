import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// The security CI glob only covers this directory. Run the Worker's synthetic
// fixtures here too, without editing the existing CI/E2E classifier.
import './independent-scheduler/worker.test.mjs';

test('independent scheduler bundles the shared collection evidence without external modules', async () => {
  const { metafile, outputFiles } = await build({
    absWorkingDir: fileURLToPath(new URL('../..', import.meta.url)),
    entryPoints: ['scripts/security/independent-scheduler/worker.mjs'],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    metafile: true,
    write: false,
    logLevel: 'silent',
  });
  assert.ok(Object.hasOwn(metafile.inputs, 'scripts/security/monitor-run-evidence.mjs'));
  assert.deepEqual(Object.values(metafile.outputs).flatMap(output => output.imports), []);
  assert.equal(outputFiles.length, 1);

  // Load the ESM without invoking scheduled(), so nothing is dispatched or sent.
  const encoded = Buffer.from(outputFiles[0].text, 'utf8').toString('base64');
  const bundled = await import(`data:text/javascript;base64,${encoded}`);
  assert.equal(typeof bundled.default.scheduled, 'function');
});
