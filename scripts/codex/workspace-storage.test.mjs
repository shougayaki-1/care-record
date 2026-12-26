import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dependencyIdentity, chooseDependencyReuse, inventoryWorkspaceStorage, accumulateStorageSize } from './lib/workspace-storage.mjs';

async function fixture(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'storage-inventory-fixture-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const source = join(base, 'source'), target = join(base, 'target');
  for (const root of [source,target]) {
    await mkdir(root);
    await writeFile(join(root,'package.json'), '{"name":"synthetic"}');
    await writeFile(join(root,'package-lock.json'), '{"lockfileVersion":3}');
  }
  await mkdir(join(source,'node_modules'));
  await writeFile(join(source,'node_modules','fixture'), 'abc');
  return { source,target };
}
const runtime = { node: '24.0.0', abi: '137', platform: 'darwin', arch: 'arm64', npm: '11.0.0', installProfile: 'reviewed-ci-no-script' };
test('matching manifests are necessary but not sufficient for independent clone or immutable sharing', async t => {
  const { source,target } = await fixture(t);
  const input = { source: await dependencyIdentity(source), target: await dependencyIdentity(target),
    sourceRuntime: runtime, targetRuntime: runtime, installationVerified: true,
    sourceQuiescent: true, targetQuiescent: true, sameApfsVolume: true };
  assert.equal(chooseDependencyReuse(input).method,'apfs-clone-candidate');
  for (const patch of [{installationVerified:false},{sourceQuiescent:false},{targetQuiescent:false},
    {targetRuntime:{...runtime,abi:'138'}},{targetRuntime:{...runtime,installProfile:''}},{sameApfsVolume:false}])
    assert.equal(chooseDependencyReuse({...input,...patch}).method,'separate-install-review');
  assert.equal(chooseDependencyReuse({...input,sameApfsVolume:false,sharedReadOnly:true,consumerReadOnly:true}).method,'read-only-shared-candidate');
  await writeFile(join(target,'package-lock.json'),'{}');
  assert.equal(chooseDependencyReuse({...input,target:await dependencyIdentity(target)}).method,'separate-install-review');
  await symlink(join(source,'node_modules'),join(target,'node_modules'));
  assert.equal((await dependencyIdentity(target)).modules,'shared-link');
  assert.equal(chooseDependencyReuse({...input,target:await dependencyIdentity(target)}).method,'separate-install-review');
});
test('inventory checks activity, dirty, tracking, shared links, size and never authorizes deletion', async t => {
  const { source,target } = await fixture(t);
  await mkdir(join(source,'.next'));
  await writeFile(join(source,'.next','fixture'),'1234');
  await symlink(join(source,'node_modules'),join(target,'node_modules'));
  const inspectGit = async () => ({dirty:false,tracked:[],ignored:['node_modules','.next']});
  const activity = new Map([[source,'quiescent'],[target,'quiescent']]);
  const rows = await inventoryWorkspaceStorage({worktrees:[source,target],inspectGit,activity});
  assert.equal(rows.find(r=>r.root===source&&r.name==='node_modules').sameInventoryShared,true);
  assert.equal(rows.find(r=>r.root===source&&r.name==='node_modules').disposition,'preserve');
  assert.equal(rows.find(r=>r.root===target&&r.name==='node_modules').size,null);
  assert.equal(rows.find(r=>r.name==='.next').size.bytes,4);
  assert.equal(rows.find(r=>r.name==='.next').disposition,'review-only');
  assert.ok(rows.every(r=>r.authorization==='not-granted'));
  for (const bad of [{dirty:true,tracked:[],ignored:['.next']},{dirty:false,tracked:['.next'],ignored:['.next']},
    {dirty:false,tracked:[],ignored:[]}]) {
    const result=await inventoryWorkspaceStorage({worktrees:[source],inspectGit:async()=>bad,activity});
    assert.equal(result.find(r=>r.name==='.next').disposition,'preserve');
  }
  const unknown=await inventoryWorkspaceStorage({worktrees:[source],inspectGit});
  assert.ok(unknown.every(r=>r.disposition==='preserve'));
  const bounded=await inventoryWorkspaceStorage({worktrees:[source],inspectGit,activity,maxEntries:1});
  assert.ok(bounded.every(r=>r.disposition==='preserve'&&!r.size.complete));
});

test('explicit CLI inventories only a registered synthetic worktree, never mutates bytes', async t => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { fileURLToPath } = await import('node:url');
  const exec = promisify(execFile);
  const cli = fileURLToPath(new URL('./workspace-storage-inventory.mjs', import.meta.url));
  const { source,target } = await fixture(t);
  const git = (...args) => exec('git',args,{cwd:source,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}});
  await git('init','-b','main');
  await git('config','user.name','Synthetic');
  await git('config','user.email','synthetic@example.invalid');
  await writeFile(join(source,'.gitignore'),'/node_modules\n');
  await git('add','.');
  await git('commit','-m','fixture');
  const { stdout } = await exec(process.execPath,[cli,source],{cwd:source});
  const report = JSON.parse(stdout);
  assert.equal(report.reviewOnly,true);
  assert.equal(report.rows.length,1);
  assert.equal(report.rows[0].size.bytes,3);
  assert.equal(report.rows[0].disposition,'preserve');
  assert.equal(report.rows[0].authorization,'not-granted');
  const overridden = await exec(process.execPath,[cli,source],{cwd:source,env:{...process.env,
    GIT_DIR:join(target,'wrong-git'),GIT_WORK_TREE:target,GIT_INDEX_FILE:join(target,'wrong-index'),
    GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.worktree',GIT_CONFIG_VALUE_0:target}});
  assert.deepEqual(JSON.parse(overridden.stdout),report);
  assert.equal((await git('status','--porcelain')).stdout,'');
  await assert.rejects(exec(process.execPath,[cli,target],{cwd:source}),/Unregistered worktree/);
});

test('descendant links and unsupported filesystem entries make size incomplete', async t => {
  const { source, target } = await fixture(t);
  const inspectGit = async () => ({dirty:false,tracked:[],ignored:['node_modules']});
  const activity = new Map([[source,'quiescent']]);
  await writeFile(join(target,'must-not-count'),'not part of source');
  await mkdir(join(source,'node_modules','.bin'));
  await symlink(target,join(source,'node_modules','linked'));
  await symlink(join(source,'node_modules','fixture'),join(source,'node_modules','.bin','fixture'));
  await symlink(join(target,'missing'),join(source,'node_modules','broken'));
  await writeFile(join(source,'node_modules','other'), '12345');
  const linked = await inventoryWorkspaceStorage({worktrees:[source],inspectGit,activity});
  assert.equal(linked[0].size.complete,false);
  assert.equal(linked[0].size.enumerationComplete,true);
  assert.equal(linked[0].size.skippedLinks,3);
  assert.equal(linked[0].size.bytes,8);
  assert.ok(linked[0].reasons.includes('size-incomplete'));
  assert.equal(linked[0].authorization,'not-granted');
  assert.equal(linked[0].disposition,'preserve');
  // A FIFO is deliberately not read. POSIX temporary fixture only.
  await rm(join(source,'node_modules','linked'));
  if (process.platform !== 'win32') {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    await promisify(execFile)('mkfifo',[join(source,'node_modules','fifo')]);
    const unsupported = await inventoryWorkspaceStorage({worktrees:[source],inspectGit,activity});
    assert.equal(unsupported[0].size.complete,false);
    assert.equal(unsupported[0].size.skippedOther,1);
    assert.equal(unsupported[0].size.bytes,8);
    assert.equal(unsupported[0].disposition,'preserve');
  }
});

test('size accounting rejects unknown, negative, noninteger and overflowing metadata', () => {
  const base={bytes:2,blocks:3};
  assert.deepEqual(accumulateStorageSize(base,{size:0,blocks:0}),base);
  assert.deepEqual(accumulateStorageSize(base,{size:4,blocks:2}),{bytes:6,blocks:5});
  for(const invalid of [undefined,null,NaN,Infinity,-1,0.5,Number.MAX_SAFE_INTEGER+1]) {
    assert.equal(accumulateStorageSize(base,{size:invalid,blocks:1}),null);
    assert.equal(accumulateStorageSize(base,{size:1,blocks:invalid}),null);
  }
  assert.equal(accumulateStorageSize(base,{size:Number.MAX_SAFE_INTEGER,blocks:1}),null);
  assert.equal(accumulateStorageSize(base,{size:1,blocks:Number.MAX_SAFE_INTEGER}),null);
});
