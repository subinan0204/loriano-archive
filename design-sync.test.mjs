import { test } from 'node:test';
import assert from 'node:assert/strict';
import {createSyncStore} from './design-sync-store.mjs';
import {VaultClient,startVault,joinVault,recoverVault} from './design-sync-client.mjs';
import {makeVault,randomToken,readInvite,seal,unseal,slotKey,assetKey} from './design-sync-crypto.mjs';
import {inspectLegacyBackup} from './design-sync-legacy.mjs';
import {startLoopback} from './design-sync-loopback.mjs';

const v1='SYNTHETIC01',v2='SYNTHETIC02';
// Signature-only fixtures; UI separately generates valid PNG pixels with a canvas.
const png=n=>Uint8Array.of(137,80,78,71,13,10,26,10,0,0,0,n);
const file=n=>({bytes:png(n),mime:'image/png'});
const denied=(fn,code)=>assert.rejects(async()=>fn(),e=>e.code===code);
const active=(c,v,k)=>c.snapshot().items.find(x=>x.videoId===v&&x.kind===k);
async function createInternal(store){
  const secrets=await makeVault(),deviceId=randomToken(16),deviceToken=randomToken();
  await store.create({vaultId:secrets.vaultId,recoveryProof:secrets.recoveryProof,deviceId,deviceToken});
  const config={vaultId:secrets.vaultId,rootKey:secrets.rootKey,deviceId,deviceToken};
  return {config,client:new VaultClient(store,config),recoveryCode:secrets.recoveryCode};
}

await test('two devices: image, back-and-forth link changes, replacement, unlink, relink, delete and recovery',async()=>{
  const store=createSyncStore();const {client:a,recoveryCode}=await startVault(store);const pair=await a.pair();
  await a.queueImage(v1,'thumb',file(1));await a.sync();
  const b=await joinVault(store,pair);await b.sync();assert.deepEqual((await b.getImage(v1,'thumb')).bytes,png(1));
  await denied(()=>joinVault(store,pair),'unauthorized');
  await b.queueImage(v2,'cover',file(2));await b.sync();await a.sync();assert.deepEqual((await a.getImage(v2,'cover')).bytes,png(2));
  await a.queueImage(v1,'thumb',file(3));await a.sync();await b.sync();assert.deepEqual((await b.getImage(v1,'thumb')).bytes,png(3));
  const saved=active(b,v1,'thumb');await b.queueAction(v1,'thumb','unlink');await b.sync();await a.sync();assert.equal(await a.getImage(v1,'thumb'),null);
  await a.queueReference(v1,'thumb',saved);await a.sync();await b.sync();assert.deepEqual((await b.getImage(v1,'thumb')).bytes,png(3));
  await a.queueAction(v1,'thumb','delete');await a.sync();await b.sync();assert.equal(active(b,v1,'thumb').action,'delete');assert.equal(await b.getImage(v1,'thumb'),null);
  const c=await recoverVault(store,recoveryCode);await c.sync();assert.deepEqual((await c.getImage(v2,'cover')).bytes,png(2));assert.equal(active(c,v1,'thumb').action,'delete');
  const bInvite=await b.pair();await a.revoke(b.snapshot().deviceId);
  await denied(()=>b.sync(),'unauthorized');await denied(()=>joinVault(store,bInvite),'unauthorized');
});

await test('offline queue and cached image; explicit conflict preserves both intents',async()=>{
  const store=createSyncStore();const {client:a}=await startVault(store);const b=await joinVault(store,await a.pair());
  await a.queueImage(v1,'cover',file(5));await a.sync();await b.sync();await b.getImage(v1,'cover');
  b.setOnline(false);assert.deepEqual((await b.getImage(v1,'cover')).bytes,png(5));
  await b.queueImage(v1,'cover',file(8));assert.equal((await b.sync()).state,'offline');assert.equal(b.snapshot().pending,1);
  await a.queueImage(v1,'cover',file(7));await a.sync();b.setOnline(true);assert.equal((await b.sync()).state,'conflict');assert.equal(b.snapshot().pending,1);assert.deepEqual((await b.getImage(v1,'cover')).bytes,png(7));
  await b.resolve(v1,'cover','keep-local');await b.sync();await a.sync();assert.deepEqual((await a.getImage(v1,'cover')).bytes,png(8));
  await a.queueAction(v1,'cover','unlink');await b.queueImage(v1,'cover',file(9));await b.sync();assert.equal((await a.sync()).state,'conflict');
  await a.resolve(v1,'cover','keep-remote');await a.sync();assert.deepEqual((await a.getImage(v1,'cover')).bytes,png(9));
});

await test('interrupted acknowledgement, encrypted checkpoint and instance restart',async()=>{
  const store=createSyncStore();const {config}=await createInternal(store);let drop=true;
  const flaky={...store,push:async(...args)=>{const entry=await store.push(...args);if(drop){drop=false;throw Error('interrupted acknowledgement');}return entry;}};
  const a=new VaultClient(flaky,config);await a.queueImage(v1,'cover',file(1));
  await assert.rejects(a.sync(),/interrupted/);assert.equal(a.snapshot().pending,1);
  const checkpoint=await a.checkpoint();assert.equal(JSON.stringify(checkpoint).includes(v1),false);
  const newA=new VaultClient(store,config);await newA.restoreCheckpoint(checkpoint);await newA.sync();assert.equal(newA.snapshot().pending,0);
  const log=await store.pull(config.vaultId,config.deviceToken);assert.equal(log.ops.length,1);assert.equal(active(newA,v1,'cover').version,1);
  const bad=new VaultClient(store,{...config,deviceId:randomToken(16)});await assert.rejects(bad.restoreCheckpoint(checkpoint));
});

await test('vault isolation, wrong code, invite expiry, ciphertext integrity and no secret in payload',async()=>{
  let now=123456;const store=createSyncStore({now:()=>now});const x=await createInternal(store),y=await createInternal(store);
  const pairing=await x.client.pair(120000);const info=await readInvite(pairing);
  assert.notEqual(info.seed,x.config.rootKey);assert.notEqual(info.claimProof,info.seed);
  now+=120001;await denied(()=>joinVault(store,pairing),'unauthorized');await assert.rejects(recoverVault(store,'invalid-code'));
  await denied(()=>store.recover(x.config.vaultId,{recoveryProof:randomToken(),deviceId:randomToken(16),deviceToken:randomToken()}),'unauthorized');
  await x.client.queueImage(v1,'thumb',file(5));await x.client.sync();
  const record=active(x.client,v1,'thumb');
  await denied(()=>store.pull(x.config.vaultId,y.config.deviceToken),'unauthorized');
  await denied(()=>store.getAsset(x.config.vaultId,y.config.deviceToken,record.assetId),'unauthorized');
  const r=await store.pull(x.config.vaultId,x.config.deviceToken);assert(!JSON.stringify(r).includes(v1));
  assert(!JSON.stringify(r).includes(x.config.rootKey));assert(!JSON.stringify(r).includes(x.config.deviceToken));
  const sealed=await seal(x.config.vaultId,x.config.rootKey,'context',png(3));await assert.rejects(unseal(x.config.vaultId,x.config.rootKey,'wrong context',sealed));
  const tampered={...sealed,ct:(sealed.ct[0]==='A'?'B':'A')+sealed.ct.slice(1)};await assert.rejects(unseal(x.config.vaultId,x.config.rootKey,'context',tampered));
  assert.notEqual(await slotKey(x.config.vaultId,x.config.rootKey,v1,'thumb'),await slotKey(y.config.vaultId,y.config.rootKey,v1,'thumb'));
  assert.notEqual(await assetKey(x.config.vaultId,x.config.rootKey,png(5)),await assetKey(y.config.vaultId,y.config.rootKey,png(5)));
});

await test('invalid image, idempotent dedup, and server CAS rejects invalid links before mutation',async()=>{
  const store=createSyncStore();const {client:a,config}=await createInternal(store);
  await denied(()=>a.queueImage(v1,'cover',{bytes:png(4),mime:'image/jpeg'}),'invalid_image');
  await a.queueImage(v1,'cover',file(4));await a.sync();await a.queueImage(v2,'cover',file(4));await a.sync();
  assert.equal(active(a,v1,'cover').assetId,active(a,v2,'cover').assetId);
  const op={opId:randomToken(16),slotId:randomToken(),expectedVersion:0,assetId:randomToken(),body:await seal(config.vaultId,config.rootKey,'fixture',png(5))};
  await denied(()=>store.push(config.vaultId,config.deviceToken,op),'not_found');
  const log=await store.pull(config.vaultId,config.deviceToken);assert.equal(log.ops.length,2);
});

function backup({corrupt=false}={}){
  const thumb='11111111-1111-4111-8111-111111111111',common='22222222-2222-4222-8222-222222222222';
  const header=Buffer.from(JSON.stringify({assets:[{id:thumb,kind:'thumb',name:'private-fixture.png',added:1,size:12},{id:common,kind:'common',name:'excluded.png',added:1,size:12}],links:[{key:v1+':thumb',videoId:v1,kind:'thumb',assetId:thumb}]}));
  const size=Buffer.alloc(4);size.writeUInt32BE(header.length);
  return Uint8Array.from(Buffer.concat([Buffer.from('LORIANO1'),size,header,corrupt?Buffer.alloc(12):Buffer.from(png(1)),Buffer.from(png(2))]));
}
await test('legacy backup preflight is read-only and excludes common and filenames',async()=>{
  const source=backup();const old=source.slice();const found=await inspectLegacyBackup(source,{videoIds:new Set([v2])});
  assert.deepEqual(found.counts,{thumb:1,cover:0,common:1,links:1});assert.equal(found.outsidePlaylist.length,1);assert.equal(found.records.length,1);assert.equal(typeof found.records[0].digest,'string');
  assert(!JSON.stringify(found).includes('private-fixture'));assert.deepEqual(source,old);await assert.rejects(inspectLegacyBackup(backup({corrupt:true})));
  await assert.rejects(inspectLegacyBackup(source.slice(0,-1)));
});

await test('quota exhaustion does not change the prior accepted log or image',async()=>{
  const store=createSyncStore({limits:{maxOps:1}});const {client:a}=await startVault(store);
  await a.queueImage(v1,'thumb',file(4));await a.sync();
  await a.queueImage(v1,'thumb',file(19));await denied(()=>a.sync(),'quota');
  assert.equal(a.snapshot().pending,1);assert.equal(active(a,v1,'thumb').version,1);assert.deepEqual((await a.getImage(v1,'thumb')).bytes,png(4));
  const b=await joinVault(store,await a.pair());await b.sync();assert.equal(active(b,v1,'thumb').version,1);assert.deepEqual((await b.getImage(v1,'thumb')).bytes,png(4));
});

await test('actual loopback HTTP transport, static allowlist and origin guard',async()=>{
  const server=await startLoopback({port:43192});
  try{
    const render=await fetch(server.origin);assert.equal(render.status,200);const html=await render.text();assert.match(html,/LORIANO/i);
    assert.doesNotMatch(html,/<input[^>]*type\s*=\s*["']?file/i);assert.match(render.headers.get('content-security-policy'),/connect-src 'self'/);
    const bundle=await fetch(server.origin+'/design-sync-lab.mjs');assert.equal(bundle.status,200);const script=await bundle.text();
    assert.doesNotMatch(script,/\b(?:indexedDB|localStorage|sessionStorage)\b/);
    for(const m of script.matchAll(/byId\('([a-z-]+)'\)/g))assert(html.includes('id="'+m[1]+'"'),'Missing lab element '+m[1]);
    assert.equal((await fetch(server.origin+'/index.html')).status,404);
    const foreign=await fetch(server.origin+'/api/pull',{method:'POST',headers:{Origin:'https://unrelated.example','Content-Type':'application/json'},body:'[]'});assert.equal(foreign.status,403);
    const makeTransport=()=>new Proxy({}, {get:(_,k)=>async(...args)=>{
      const r=await fetch(server.origin+'/api/'+k,{method:'POST',headers:{Origin:server.origin,'Content-Type':'application/json'},body:JSON.stringify(args)});const j=await r.json();
      if(!r.ok)throw Object.assign(Error(j.code),j);return j.value;
    }});
    const {client:a}=await startVault(makeTransport());const b=await joinVault(makeTransport(),await a.pair());
    await a.queueImage(v1,'thumb',file(18));await a.sync();await b.sync();assert.deepEqual((await b.getImage(v1,'thumb')).bytes,png(18));
  }finally{await server.close();}
});
