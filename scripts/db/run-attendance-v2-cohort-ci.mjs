// Gate0–1 only: dedicated ephemeral full stack for a reusable V2 cohort.
// No V2 formal mode, private authority or external service is enabled.
import { createServer } from 'node:net';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { isIPv4 } from 'node:net';
import { reserveCohortRelay } from './cohort-loopback-relay.mjs';
import { randomUUID } from 'node:crypto';
import { existsSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureLocalE2E } from '../e2e/local-config.mjs';

const execFileAsync=promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
const project = `care-record-v2-cohort-${suffix}`;
const runOwner = `${process.env.GITHUB_RUN_ID}:${process.env.GITHUB_RUN_ATTEMPT}`;
const ownerLabel = 'care-record.cohort-owner';
const hostBinding = 'com.docker.network.bridge.host_binding_ipv4';
const safeEnvironment = Object.fromEntries(
  ['PATH', 'HOME', 'TMPDIR', 'SYSTEMROOT', 'GITHUB_ACTIONS', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT','GITHUB_WORKSPACE','PLAYWRIGHT_BROWSERS_PATH'].filter(key => process.env[key]).map(key => [key, process.env[key]]),
);
const source = resolve(root, 'supabase');
let stage = 'confirm local Docker';
let env = safeEnvironment;
let workdir;
let networkId;
let dbRelay,apiRelay;
const endpointPins=new Map();
let startAttempted = false;
let cleanupFailed = false;
let exitCode = 1;
let failureKind='unknown';
let failureExit='unknown';
let failureSizes={stdout:0,stderr:0};
// Emit only fixed enums, never tool strings (they can contain local keys).
function classifyFailure(result) {
  if(result.error?.code==='ETIMEDOUT') return 'timeout';
  if(result.error?.code==='ENOENT') return 'executable-unavailable';
  if(result.error?.code==='EACCES'||result.error?.code==='EPERM') return 'local-permission';
  const output=`${result.stderr??''}\n${result.stdout??''}`;
  if(/port is already allocated/i.test(output)) return 'port-already-allocated';
  if(/bind: address already in use/i.test(output)) return 'bind-address-in-use';
  if(/failed to pull|pull access denied|manifest unknown|registry.+(?:denied|unauthorized)|failed to resolve reference/i.test(output)) return 'image-pull';
  if(/network.+(?:not found|does not exist)|failed to (?:create|connect|attach).+network|network.*internal.*(?:unsupported|not supported)|invalid network/i.test(output)) return 'network-configuration';
  if(/connection refused/i.test(output)) return 'connection-refused';
  if(/no route to host|network is unreachable/i.test(output)) return 'network-unreachable';
  if(/i\/o timeout|context deadline exceeded/i.test(output)) return 'connect-timeout';
  if(/failed to connect to (?:localhost|127\.0\.0\.1)/i.test(output)) return 'local-connectivity';
  if(/unhealthy/i.test(output)) return 'service-unhealthy';
  if(/health check|healthcheck|service.+not ready/i.test(output)) return 'service-health';
  if(/config.toml|failed to (?:parse|load) config|invalid configuration/i.test(output)) return 'configuration';
  if(/SQLSTATE|applying migration.+failed|syntax error at or near/i.test(output)) return 'migration';
  if(/permission denied|operation not permitted/i.test(output)) return 'local-permission';
  if(/no space left|disk quota/i.test(output)) return 'storage';
  return 'unknown';
}


function run(command, args, { inherit = false, timeout = 30_000 } = {}) {
  const result = spawnSync(command, args, {
    cwd: workdir ?? '/tmp', env, encoding: 'utf8',
    stdio: ['ignore', inherit ? 'inherit' : 'pipe', inherit ? 'inherit' : 'pipe'],
    timeout, killSignal: 'SIGKILL',
  });
  // Don't print tool output (e.g., status/start can emit disposable credentials).
  if (result.error || result.status !== 0) {
    failureKind=classifyFailure(result);
    failureSizes={stdout:Buffer.byteLength(result.stdout??''),stderr:Buffer.byteLength(result.stderr??'')};
    failureExit=Number.isInteger(result.status)&&result.status>=0&&result.status<=255?String(result.status):'unknown';
    throw new Error(stage);
  }
  return result.stdout?.trim();
}

// This probe uses the exact launcher network ID, no logs/env/inspect raw output.
// The CLI may already have removed failed-start containers; that is distinct.
function reportOwnedStates() {
  if(!networkId) return;
  try {
    const [network]=JSON.parse(run('docker',['network','inspect',networkId],{timeout:5000}));
    if(network.Id!==networkId||network.Name!==project||network.Internal!==true||network.Labels?.[ownerLabel]!==runOwner||network.Labels?.['care-record.cohort-project']!==project) throw new Error('network identity');
    const ids=Object.keys(network.Containers??{});
    if(!ids.length){console.error('Diagnostic stack: owned-containers=0');return;}
    if(ids.length>20||ids.some(id=>!/^[a-f0-9]{64}$/.test(id))) throw new Error('container identity');
    const items=run('docker',['inspect','--type','container','--format','{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}',...ids],{timeout:5000}).split('\n').map(line=>line.split('|'));
    if(items.length!==ids.length||items.some(item=>item.length!==2)) throw new Error('state shape');
    const states={created:0,running:0,exited:0,restarting:0,other:0,healthy:0,unhealthy:0,starting:0,noHealth:0};
    for(const [nativeState,nativeHealth] of items){
      const status=['created','running','exited','restarting'].includes(nativeState)?nativeState:'other';
      states[status]++;
      const health=['healthy','unhealthy','starting'].includes(nativeHealth)?nativeHealth:'noHealth';
      states[health]++;
    }
    console.error(`Diagnostic stack: ${JSON.stringify(states)}`);
  } catch {console.error('Diagnostic stack: owned-state-unavailable');}
}

async function localPorts(config) {
  const portLine = /^([ \t]*(?:port|shadow_port|inspector_port)[ \t]*=[ \t]*)(\d+)([ \t]*(?:#.*)?)$/gm;
  const sourcePorts = [...new Set([...config.matchAll(portLine)].map(([, , port]) => port))];
  if(!/^\[api\][^[]*\bport = 54321$/m.test(config)||!/^\[db\][^[]*\bport = 54322$/m.test(config)) throw new Error(stage);
  dbRelay=await reserveCohortRelay('db',resolveOwnedEndpoint);
  apiRelay=await reserveCohortRelay('kong',resolveOwnedEndpoint);
  const replacements=new Map([['54321',apiRelay.port],['54322',dbRelay.port]]);
  const listeners=[];
  try {
    for(const sourcePort of sourcePorts){
      if(replacements.has(sourcePort))continue;
      const server=createServer();listeners.push(server);
      await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
      replacements.set(sourcePort,server.address().port);
    }
    return config.replace(portLine,(_match,prefix,port,suffix)=>`${prefix}${replacements.get(port)}${suffix}`);
  }finally{await Promise.all(listeners.map(server=>new Promise(done=>server.close(done))));}
}
async function resolveOwnedEndpoint(kind){
  const query=async(...args)=>(await execFileAsync('docker',args,{cwd:workdir,env,encoding:'utf8',timeout:750,maxBuffer:128_000})).stdout.trim();
  if(!networkId||!['db','kong'].includes(kind))throw new Error('No owned network');
  const [n]=JSON.parse(await query('network','inspect',networkId));
  if(n.Id!==networkId||n.Name!==project||n.Driver!=='bridge'||n.Internal!==true||
    n.Labels?.[ownerLabel]!==runOwner||n.Labels?.['care-record.cohort-project']!==project)throw new Error('Network custody mismatch');
  const expected=`supabase_${kind}_${project}`;
  const entries=Object.entries(n.Containers??{}).filter(([,v])=>v.Name===expected);
  if(entries.length!==1||!/^[a-f0-9]{64}$/.test(entries[0][0]))throw new Error('Endpoint not ready');
  const [id,entry]=entries[0];
  const [c]=(await query('inspect','--type','container',id,'--format','{{json .Id}}|{{json .Name}}|{{json .Config.Labels}}|{{json .NetworkSettings.Networks}}|{{json .NetworkSettings.Ports}}|{{json .HostConfig.Privileged}}|{{json .State.Running}}|{{json .HostConfig.NetworkMode}}|{{json .HostConfig.PidMode}}|{{json .Mounts}}')).split('\n').map(line=>line.split('|').map(JSON.parse));
  const [actualId,name,labels,networks,ports,privileged,running,networkMode,pidMode,mounts]=c;
  const ip=networks?.[project]?.IPAddress;
  if(actualId!==id||name!==`/${expected}`||labels?.['com.supabase.cli.project']!==project||
    Object.keys(networks??{}).length!==1||networks[project].NetworkID!==networkId||!isIPv4(ip)||
    entry.IPv4Address?.split('/')[0]!==ip||privileged!==false||running!==true||networkMode==='host'||pidMode==='host'||
    Object.values(ports??{}).flat().filter(Boolean).length!==0)throw new Error('Endpoint custody mismatch');
  if(!Array.isArray(mounts)||mounts.some(m=>{
    const scope=m.Type==='volume'&&typeof m.Name==='string'&&m.Name.endsWith(`_${project}`);
    const bind=m.Type==='bind'&&typeof m.Source==='string'&&m.Source.startsWith(workdir+'/')&&
      !m.Source.endsWith('.sock')&&!m.Destination?.endsWith('.sock');
    return !(scope||bind);
  }))throw new Error('Endpoint mount mismatch');
  const addr=x=>x.split('.').reduce((a,v)=>(a*256+Number(v))>>>0,0);
  const inside=(n.IPAM?.Config??[]).some(e=>{
    const [base,bits]=String(e.Subnet??'').split('/');const width=Number(bits);
    if(!isIPv4(base)||!Number.isInteger(width)||width<8||width>30)return false;
    const mask=(0xffffffff<<(32-width))>>>0;
    return (addr(ip)&mask)===(addr(base)&mask)&&ip!==base&&ip!==e.Gateway;
  });
  if(!inside)throw new Error('Endpoint outside owned subnet');
  const pin=`${id}|${ip}`;
  if(endpointPins.has(kind)&&endpointPins.get(kind)!==pin)throw new Error('Endpoint replaced');
  endpointPins.set(kind,pin);
  return ip;
}
// Keep relay listeners alive while the CLI and the real Auth child execute.
async function runAsync(command,args,timeout,inherit=false){
  const result=await new Promise(resolve=>{
    const child=spawn(command,args,{cwd:workdir,env,stdio:['ignore',inherit?'inherit':'pipe',inherit?'inherit':'pipe']});
    let stdout='',stderr='',error;
    const collect=(old,chunk)=>old.length+chunk.length>2_000_000?old:old+chunk.toString();
    child.stdout?.on('data',chunk=>{stdout=collect(stdout,chunk);});
    child.stderr?.on('data',chunk=>{stderr=collect(stderr,chunk);});
    child.once('error',e=>{error=e;});
    const timer=setTimeout(()=>{error={code:'ETIMEDOUT'};child.kill('SIGKILL');},timeout);
    child.once('close',status=>{clearTimeout(timer);resolve({status,error,stdout,stderr});});
  });
  if(result.error||result.status!==0){
    failureKind=classifyFailure(result);
    failureSizes={stdout:Buffer.byteLength(result.stdout),stderr:Buffer.byteLength(result.stderr)};
    failureExit=Number.isInteger(result.status)?String(result.status):'unknown';
    throw new Error(stage);
  }
}

try {
  if (process.env.GITHUB_ACTIONS !== 'true' || !/^\d+$/.test(process.env.GITHUB_RUN_ID ?? '') || !/^\d+$/.test(process.env.GITHUB_RUN_ATTEMPT ?? '')) throw new Error(stage);
  const socket = run('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  if (!/^unix:\/\/\/[^\s]+$/.test(socket)) throw new Error(stage);
  env = { ...safeEnvironment, DOCKER_HOST: socket };

  stage = 'check Docker supports loopback isolation';
  const version = run('docker', ['version', '--format', '{{.Server.Version}}']);
  if (Number(version.match(/^(\d+)\./)?.[1] ?? 0) < 28) throw new Error(stage);

  stage = 'prepare an empty unlinked Supabase project';
  workdir = mkdtempSync('/tmp/care-record-v2-cohort-ci-');
  const isolatedHome = join(workdir, 'home');
  mkdirSync(isolatedHome, { mode: 0o700 });
  // Public registry only. Do not load the user's cloud profiles or report telemetry.
  env = { ...env, HOME: isolatedHome, DO_NOT_TRACK: '1', SUPABASE_TELEMETRY_DISABLED: '1',
    SUPABASE_INTERNAL_IMAGE_REGISTRY: 'ghcr.io', SUPABASE_SERVICES_HOSTNAME:'127.0.0.1' };
  const workSupabase = join(workdir, 'supabase');
  mkdirSync(workSupabase, { mode: 0o700 });
  let config = configureLocalE2E(readFileSync(join(source, 'config.toml'), 'utf8'));
  if (!/^project_id\s*=\s*"care-record"\s*$/m.test(config)) throw new Error(stage);
  config = config.replace(/^project_id\s*=\s*"care-record"\s*$/m, `project_id = "${project}"\n`);
  writeFileSync(join(workSupabase, 'config.toml'), await localPorts(config), { mode: 0o600 });
  cpSync(join(source, 'migrations'), join(workSupabase, 'migrations'), { recursive: true });
  cpSync(join(source, 'templates'), join(workSupabase, 'templates'), { recursive: true });

  if (existsSync(join(workdir, '.env')) || existsSync(join(workSupabase, '.env'))) throw new Error(stage);
  stage = 'create the dedicated local Docker network';
  const id = run('docker', ['network', 'create', '--driver', 'bridge', '--internal', '--label', `${ownerLabel}=${runOwner}`, '--label', `care-record.cohort-project=${project}`, '--opt', `${hostBinding}=127.0.0.1`, project]);
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error(stage);
  networkId = id;
  const [network] = JSON.parse(run('docker', ['network', 'inspect', networkId]));
  if (network.Id !== networkId || network.Name !== project || network.Internal !== true || network.Labels?.[ownerLabel] !== runOwner || network.Labels?.['care-record.cohort-project'] !== project || network.Options?.[hostBinding] !== '127.0.0.1') throw new Error(stage);

  // Require no preexisting project resources before the CLI can start.
  const inventoryArgs = ['--filter', `label=com.supabase.cli.project=${project}`];
  const nameFilter = ['--filter', `name=${project}`];
  if (run('docker',['ps','-aq',...inventoryArgs]) || run('docker',['ps','-aq',...nameFilter])
    || run('docker',['volume','ls','-q',...inventoryArgs]) || run('docker',['volume','ls','-q',...nameFilter])) throw new Error(stage);
  stage = 'start disposable Supabase';
  startAttempted = true;
  const supabase = [
    '--workdir', workdir, '--network-id', project,
  ];
  await runAsync('supabase',['start',...supabase],8*60_000);

  stage = 'verify no Docker-published ports and exact relay endpoints before seeding';
  const [started] = JSON.parse(run('docker', ['network', 'inspect', networkId]));
  if(started.Id!==networkId||started.Internal!==true||started.Labels?.[ownerLabel]!==runOwner) throw new Error(stage);
  const containers = Object.keys(started.Containers ?? {});
  if (!containers.length) throw new Error(stage);
  const inspections = JSON.parse(run('docker', ['inspect', '--type', 'container', ...containers]));
  if (!inspections.some(container => container.Name === `/supabase_kong_${project}`)
    || inspections.some(container => Object.values(container.NetworkSettings.Ports ?? {}).flat()
      .some(Boolean))) throw new Error(stage);
  await resolveOwnedEndpoint('db');await resolveOwnedEndpoint('kong');

  // Bind child admission to this exact launcher-owned network, not a name match.
  env = {...env, CARE_RECORD_COHORT_NETWORK_ID: networkId, CARE_RECORD_COHORT_PROJECT: project, CARE_RECORD_COHORT_RELAY_API_PORT:String(apiRelay.port), CARE_RECORD_COHORT_RELAY_DB_PORT:String(dbRelay.port), CARE_RECORD_COHORT_RELAY_PID:String(process.pid), CARE_RECORD_COHORT_FIRST_SETUP:process.env.CARE_RECORD_COHORT_FIRST_SETUP==='true'?'true':'false'};
  stage = 'run the synthetic V1 enrollment gate';
  await runAsync(process.execPath,[join(root,'scripts/db/attendance-v2-cohort-gate01.mjs'),workdir],(env.CARE_RECORD_COHORT_FIRST_SETUP==='true'?7:2)*60_000,true);
  exitCode = 0;
} catch {
  console.error(`FAIL: V2 cohort could not ${stage} (details withheld).`);
  console.error(`Diagnostic: category=${failureKind}; exit=${failureExit}; stdout_bytes=${failureSizes.stdout}; stderr_bytes=${failureSizes.stderr}`);
  if(startAttempted) reportOwnedStates();
} finally {
  for(const relay of [apiRelay,dbRelay])if(relay)try{await relay.close();}catch{cleanupFailed=true;}
  if (startAttempted) {
    try {
      run('supabase', ['stop', '--no-backup', '--workdir', workdir, '--network-id', project], { timeout: 60_000 });
    } catch { cleanupFailed = true; }
  }
  if (networkId) {
    try {
      // The CLI may already have removed the dedicated network.
      const live = run('docker', ['network', 'ls', '--no-trunc', '--filter', `id=${networkId}`, '--format', '{{.ID}}']);
      if (live === networkId) run('docker', ['network', 'rm', networkId]);
      else if (live) throw new Error('Unexpected network listing');
    } catch { cleanupFailed = true; }
  }
  if (startAttempted) {
    try {
      const labels=['--filter', `label=com.supabase.cli.project=${project}`];
      const names=['--filter', `name=${project}`];
      if (run('docker',['ps','-aq',...labels]) || run('docker',['ps','-aq',...names])
        || run('docker',['volume','ls','-q',...labels]) || run('docker',['volume','ls','-q',...names])) throw new Error('Scoped resources remain');
    } catch { cleanupFailed=true; }
  }
  if (cleanupFailed) console.error(`FAIL: V2 cohort disposable cleanup incomplete for ${project}.`);
  else if (workdir) rmSync(workdir, { recursive: true, force: true });
}
process.exitCode = cleanupFailed ? 1 : exitCode;
