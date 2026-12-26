import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./reset-and-pull-meta.sh', import.meta.url));
const image = 'supabase/postgres-meta:v0.96.1';

for (const [reset, pull, tag] of [[0, 0, 0], [9, 0, 0], [0, 8, 0], [9, 8, 0], [0, 0, 7]]) {
  test(`reset=${reset} pull=${pull} tag=${tag} requires both preparations before tagging`, t => {
    const cwd = mkdtempSync(join(tmpdir(), 'meta-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    // A bounded rendezvous fails if the commands run sequentially.
    for (const [tool, peer, status] of [['docker', 'supabase', pull], ['supabase', 'docker', reset]]) {
      writeFileSync(join(cwd, tool), `#!/bin/bash
set -eu
if [[ "$1" == tag ]]; then
  [[ -f docker.done && -f supabase.done ]] || exit 42
  echo "$*" > tagged
  exit ${tag}
fi
echo "$*" > ${tool}.started
for ((i=0; i<100; i++)); do
  if [[ -f ${peer}.started ]]; then
    touch ${tool}.done
    exit ${status}
  fi
  sleep 0.02
done
exit 41
`, { mode: 0o700 });
    }
    const result = spawnSync('/bin/bash', [script], {
      cwd, env: { PATH: `${cwd}:/usr/bin:/bin` }, encoding: 'utf8', timeout: 5000,
    });
    assert.equal(result.status, reset || pull || tag, result.stderr);
    assert.match(result.stdout, new RegExp(`reset status=${reset}, Postgres Meta pull status=${pull},`));
    const read = name => readFileSync(join(cwd, name), 'utf8').trim();
    assert.equal(read('docker.started'), `pull ghcr.io/${image}`);
    assert.equal(read('supabase.started'), 'db reset');
    if (reset || pull) assert.throws(() => read('tagged'), { code: 'ENOENT' });
    else assert.equal(read('tagged'), `tag ghcr.io/${image} public.ecr.aws/${image}`);
  });
}
