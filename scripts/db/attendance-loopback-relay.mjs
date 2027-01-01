// Fixed DB/Kong host relay for the dedicated internal-only CI network.
// No general proxy, external address, data capture, credentials, or Docker socket mount.
import { createServer, connect, isIPv4 } from 'node:net';

export const attendanceTargets=Object.freeze({db:5432,kong:8000});
// Stream completion is shared by the relay and synthetic paired-socket tests.
// It does not open a socket or select a destination.
export function pipeAttendanceSockets(client,peer,stop,onClosed){
  let normalPeerEnd=false;
  peer.on('error',stop);
  peer.once('end',()=>{normalPeerEnd=true;});
  peer.on('close',hadError=>{onClosed();if(hadError||!normalPeerEnd)stop();else if(!client.destroyed&&!client.writableEnded)client.end();});
  client.pipe(peer);peer.pipe(client);client.resume();
}
export async function reserveAttendanceRelay(kind, resolveOwnedEndpoint) {
  if(!Object.hasOwn(attendanceTargets,kind)) throw new Error('Unknown relay target');
  const port=attendanceTargets[kind];
  const sockets=new Set();
  const timers=new Set();
  let accepted=0,active=0,closed=false;
  const server=createServer({pauseOnConnect:true},async client=>{
    if(closed||client.remoteAddress!=='127.0.0.1'||accepted>=256||active>=8){client.destroy();return;}
    accepted++;active++;sockets.add(client);
    let peer;
    const stop=()=>{client.destroy();peer?.destroy();};
    client.on('error',stop);
    client.on('close',()=>{active--;sockets.delete(client);peer?.destroy();});
    client.setTimeout(30_000,stop);
    const absolute=setTimeout(stop,120_000);
    const connectDeadline=setTimeout(stop,1800);
    const quota=setInterval(()=>{if(client.bytesRead>64*1024*1024||client.bytesWritten>64*1024*1024)stop();},250);
    timers.add(absolute);timers.add(quota);timers.add(connectDeadline);
    client.once('close',()=>{clearTimeout(absolute);clearTimeout(connectDeadline);clearInterval(quota);timers.delete(absolute);timers.delete(connectDeadline);timers.delete(quota);});
    try{
      // resolveOwnedEndpoint is a launcher-owned exact Docker discovery; no
      // request bytes or user-controlled destination can select an endpoint.
      const ip=await resolveOwnedEndpoint(kind);
      if(closed||client.destroyed) return;
      if(!isIPv4(ip)||ip.startsWith('127.')||ip==='0.0.0.0'||ip.startsWith('169.254.')) throw new Error('Invalid owned endpoint');
      peer=connect({host:ip,port});
      sockets.add(peer);
      peer.on('error',stop);
      peer.once('close',()=>sockets.delete(peer));
      peer.setTimeout(30_000,stop);
      peer.once('connect',()=>{
        clearTimeout(connectDeadline);timers.delete(connectDeadline);
        pipeAttendanceSockets(client,peer,stop,()=>sockets.delete(peer));
      });
    }catch{stop();}
  });
  await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
  return Object.freeze({
    port:server.address().port,
    close:async()=>{closed=true;for(const t of timers){clearTimeout(t);clearInterval(t);}timers.clear();for(const s of sockets)s.destroy();await new Promise(ok=>server.close(ok));}
  });
}
