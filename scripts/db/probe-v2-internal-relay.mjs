// One-time non-business transport probe, never a Supabase stack or auth session.
// Official library/alpine:3.22.2 linux/amd64 manifest verified against registry digest.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, connect, isIPv4 } from 'node:net';

assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.GITHUB_REF,'refs/heads/dots/v2-internal-relay-probe-20261229');
assert.match(process.env.GITHUB_RUN_ID??'',/^\d+$/);
assert.match(process.env.GITHUB_RUN_ATTEMPT??'',/^\d+$/);
const owner=`${process.env.GITHUB_RUN_ID}:${process.env.GITHUB_RUN_ATTEMPT}`;
const name=`cr-v2-relay-${randomUUID().replaceAll('-','').slice(0,12)}`;
const image='docker.io/library/alpine@sha256:85f2b723e106c34644cd5851d7e81ee87da98ac54672b29947c052a45d31dc2f';
const label='care-record.relay-probe';
let stage='local Docker',networkId,containerId,relay,port,endpoint,cleanupFailed=false;
const env=Object.fromEntries(['PATH','HOME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
function run(...args){
  const r=spawnSync('docker',args,{env,encoding:'utf8',timeout:35_000,stdio:['ignore','pipe','pipe']});
  assert.equal(r.status,0,`stage failed: ${stage}`);
  return r.stdout.trim();
}
function socketExchange(host,port){
  return new Promise((resolve,reject)=>{
    const s=connect({host,port});let body='';
    s.setTimeout(3000,()=>s.destroy(new Error('timeout')));
    s.on('error',reject);
    s.on('data',b=>{body+=b.toString();if(body.length>64)s.destroy(new Error('oversized'));});
    s.on('end',()=>resolve(body));
  });
}
try{
  assert.match(run('context','inspect','--format','{{.Endpoints.docker.Host}}'),/^unix:\/\/\//);
  assert.ok(Number(run('version','--format','{{.Server.Version}}').split('.')[0])>=28);
  stage='public pinned image';
  run('pull','--platform','linux/amd64',image);
  stage='owned internal bridge';
  networkId=run('network','create','--driver','bridge','--internal','--label',`${label}=${owner}`,'--opt','com.docker.network.bridge.host_binding_ipv4=127.0.0.1',name);
  assert.match(networkId,/^[a-f0-9]{64}$/);
  const checkNetwork=()=>{
    const [n]=JSON.parse(run('network','inspect',networkId));
    assert.equal(n.Id,networkId);assert.equal(n.Name,name);assert.equal(n.Internal,true);assert.equal(n.Driver,'bridge');
    assert.equal(n.Labels?.[label],owner);assert.equal(n.Options?.['com.docker.network.bridge.host_binding_ipv4'],'127.0.0.1');
    return n;
  };
  assert.equal(Object.keys(checkNetwork().Containers??{}).length,0);
  stage='reserve loopback before container start';
  relay=createServer({pauseOnConnect:true},client=>{
    if(!endpoint||client.remoteAddress!=='127.0.0.1'||relay.connectionsUsed>=1){client.destroy();return;}
    relay.connectionsUsed++;
    const peer=connect({host:endpoint,port:18080});
    const close=()=>{client.destroy();peer.destroy();};
    client.setTimeout(4000,close);peer.setTimeout(4000,close);
    client.on('error',close);peer.on('error',close);
    peer.on('connect',()=>{client.pipe(peer);peer.pipe(client);client.resume();});
    client.on('close',()=>peer.destroy());peer.on('close',()=>client.end());
  });
  relay.connectionsUsed=0;
  await new Promise((ok,no)=>{relay.once('error',no);relay.listen(0,'127.0.0.1',ok);});
  port=relay.address().port;
  stage='start harmless internal listener with ignored publish request';
  containerId=run('run','--detach','--name',name,'--label',`${label}=${owner}`,'--network',networkId,
    '--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--user','65534:65534','--pids-limit','16',
    '--memory','32m','--publish',`127.0.0.1:${port}:18080`,image,'/bin/sh','-c',
    'while :; do printf "hello-internal\\n" | nc -l -p 18080 -w 3; done');
  assert.match(containerId,/^[a-f0-9]{64}$/);
  stage='verify exact sole container';
  const network=checkNetwork();
  assert.deepEqual(Object.keys(network.Containers??{}),[containerId]);
  const [c]=JSON.parse(run('inspect','--type','container',containerId));
  assert.equal(c.Id,containerId);assert.equal(c.Name,`/${name}`);assert.equal(c.Config.Labels?.[label],owner);
  assert.equal(c.HostConfig.Privileged,false);assert.equal(c.Mounts.length,0);
  assert.deepEqual(Object.keys(c.NetworkSettings.Networks??{}),[name]);
  const binding=c.NetworkSettings.Networks[name];
  assert.equal(binding.NetworkID,networkId);
  assert.ok(isIPv4(binding.IPAddress));assert.ok(!binding.IPAddress.startsWith('127.'));
  assert.ok(Object.values(c.NetworkSettings.Ports??{}).flat().filter(Boolean).length===0,'internal port unexpectedly published');
  // No host route changes and no external probe. Assert actual container has no
  // default IPv4 route; internal bridge has no route to other Docker networks.
  const routes=run('exec',containerId,'ip','route','show');
  assert.ok(!/^default\b/m.test(routes),'external default route present');
  endpoint=binding.IPAddress;
  stage='direct host-to-owned-IP echo';
  await new Promise(r=>setTimeout(r,250));
  assert.equal(await socketExchange(endpoint,18080),'hello-internal\n');
  stage='prebound loopback relay echo';
  assert.equal(await socketExchange('127.0.0.1',port),'hello-internal\n');
  assert.equal(relay.connectionsUsed,1);
  console.log('PASS: internal-only sole container, ignored port publication, no default route, direct host IP and reserved loopback relay echo.');
}catch{
  console.error(`HOLD: ${stage}`);process.exitCode=1;
}finally{
  if(relay) await new Promise(r=>relay.close(r));
  if(containerId){try{run('rm','-f',containerId);}catch{cleanupFailed=true;}}
  if(networkId){try{run('network','rm',networkId);}catch{cleanupFailed=true;}}
  try{
    if(run('ps','-aq','--filter',`name=${name}`)||run('network','ls','-q','--filter',`name=${name}`))cleanupFailed=true;
  }catch{cleanupFailed=true;}
  if(cleanupFailed){console.error('HOLD: scoped cleanup incomplete');process.exitCode=1;}
}
