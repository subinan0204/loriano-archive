import { randomToken, makeVault, readRecovery, makeInvite, readInvite, openInvite, slotKey, assetKey, seal, unseal } from './design-sync-crypto.mjs';

// Synthetic reference client only. It has no IndexedDB, playlist, or production integration.
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', {fatal:true});
const MAX_BYTES = 2 * 1024 * 1024 - 16; // Lab server ciphertext cap minus the AES-GCM tag.
const MAX_PENDING = 20;
const PAGE = 100;
const SAFE_MIME = new Set(['image/png','image/jpeg','image/webp']);
const kinds = ['thumb','cover'];
const opaque = /^[A-Za-z0-9_-]{43}$/;
const shortId = /^[A-Za-z0-9_-]{22}$/;
const actions = ['set','unlink','delete'];
const fail = code => Object.assign(new Error(code),{code});
const jsonBytes = value => enc.encode(JSON.stringify(value));
const parse = bytes => JSON.parse(dec.decode(bytes));
const clone = value => structuredClone(value);
const opAAD = op => ['operation',op.opId,op.slotId,op.expectedVersion,op.assetId];
const assetAAD = id => ['asset',id];
const localTime = () => new Date().toISOString();
function slot(videoId,kind) {
  if (typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId) || !kinds.includes(kind)) throw fail('invalid');
}
function imageMime(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 12 || bytes.byteLength > MAX_BYTES) throw fail('invalid_image');
  const p = [...bytes.subarray(0,12)];
  if ([137,80,78,71,13,10,26,10].every((v,i)=>p[i]===v)) return 'image/png';
  if (p[0]===255 && p[1]===216 && p[2]===255) return 'image/jpeg';
  if (String.fromCharCode(...p.slice(0,4))==='RIFF' && String.fromCharCode(...p.slice(8))==='WEBP') return 'image/webp';
  throw fail('invalid_image');
}
function newDevice() { return {deviceId:randomToken(16),deviceToken:randomToken(32)}; }
export async function startVault(transport) {
  const {vaultId,rootKey,recoveryCode,recoveryProof} = await makeVault();
  const device = newDevice();
  await transport.create({vaultId,recoveryProof,...device});
  return {client:new VaultClient(transport,{vaultId,rootKey,...device}),recoveryCode};
}
export async function joinVault(transport,code) {
  const info = await readInvite(code);
  const {vaultId,inviteId,claimProof} = info;
  const device = newDevice();
  const {wrappedKey} = await transport.claimInvite(vaultId,{inviteId,claimProof,...device});
  const rootKey = await openInvite(info,wrappedKey);
  return new VaultClient(transport,{vaultId,rootKey,...device});
}
export async function recoverVault(transport,code) {
  const {vaultId,rootKey,recoveryProof} = await readRecovery(code);
  const device = newDevice();
  await transport.recover(vaultId,{recoveryProof,...device});
  return new VaultClient(transport,{vaultId,rootKey,...device});
}
export class VaultClient {
  #transport; #root; #token; #vault; #device; #online = true;
  #rows = new Map(); #pending = new Map(); #conflicts = new Map();
  #cursor = 0; #lastSync = null; #state = 'idle'; #inFlight = null;
  #imageCache = new Map(); #cacheBytes = 0;
  constructor(transport,{vaultId,rootKey,deviceId,deviceToken}) {
    if (!shortId.test(vaultId) || !shortId.test(deviceId) || !opaque.test(rootKey) || !opaque.test(deviceToken)) throw fail('invalid_session');
    this.#transport=transport;this.#root=rootKey;this.#token=deviceToken;this.#vault=vaultId;this.#device=deviceId;
  }
  setOnline(value) { this.#online = Boolean(value); if(!this.#online) this.#state='offline'; else if(this.#state==='offline')this.#state='idle'; }
  snapshot() {
    return {state:this.#state,lastSync:this.#lastSync,pending:this.#pending.size,conflicts:clone([...this.#conflicts.values()]),items:clone([...this.#rows.values()]),vaultId:this.#vault,deviceId:this.#device};
  }
  async pair(ttlMs=180000) {
    if(!this.#online) throw fail('offline');
    const {code,inviteId,claimProof,wrappedKey}=await makeInvite(this.#vault,this.#root);
    await this.#transport.makeInvite(this.#vault,this.#token,{inviteId,claimProof,wrappedKey,ttlMs});
    return code;
  }
  async revoke(deviceId) {if(!this.#online)throw fail('offline');return this.#transport.revoke(this.#vault,this.#token,{deviceId});}
  async queueImage(videoId,kind,{bytes,mime}) {
    slot(videoId,kind);
    // Copy the input once to prevent caller mutation across async crypto operations.
    if (!(bytes instanceof Uint8Array) || bytes.byteLength>MAX_BYTES) throw fail('invalid_image');
    bytes=bytes.slice();
    if(!SAFE_MIME.has(mime)||imageMime(bytes)!==mime)throw fail('invalid_image');
    const id=await assetKey(this.#vault,this.#root,bytes);
    const result=await this.#stage(videoId,kind,'set',id,mime,{id,body:await seal(this.#vault,this.#root,assetAAD(id),bytes)});
    this.#remember(id,bytes,mime);
    return result;
  }
  async queueReference(videoId,kind,{assetId,mime}) {
    slot(videoId,kind);
    if(!opaque.test(assetId)||!SAFE_MIME.has(mime))throw fail('invalid_image');
    return this.#stage(videoId,kind,'set',assetId,mime);
  }
  async queueAction(videoId,kind,action) {
    slot(videoId,kind);
    if(action!=='unlink'&&action!=='delete')throw fail('invalid');
    return this.#stage(videoId,kind,action,null,null);
  }
  async #stage(videoId,kind,action,id,mime,asset) {
    const slotId=await slotKey(this.#vault,this.#root,videoId,kind);
    if(this.#pending.has(slotId))throw fail('pending_for_slot');
    if(this.#pending.size>=MAX_PENDING)throw fail('queue_full');
    const value={videoId,kind,action,assetId:id,mime};
    const op={opId:randomToken(16),slotId,expectedVersion:this.#rows.get(slotId)?.version??0,assetId:id};
    if(asset)op.asset=asset;
    op.body=await seal(this.#vault,this.#root,opAAD(op),jsonBytes(value));
    if(this.#pending.has(slotId))throw fail('pending_for_slot');
    if(this.#pending.size>=MAX_PENDING)throw fail('queue_full');
    this.#pending.set(slotId,{value,op});
    if (this.#online && this.#state==='synced') this.#state='idle';
    return this.snapshot();
  }
  async #accept(entry) {
    const op={...entry,expectedVersion:entry.version-1};
    if(!shortId.test(entry.opId)||!opaque.test(entry.slotId)||!Number.isSafeInteger(entry.version)||entry.version<1||!Number.isSafeInteger(entry.seq)||entry.seq<1)throw fail('invalid_event');
    const v=parse(await unseal(this.#vault,this.#root,opAAD(op),entry.body));
    slot(v.videoId,v.kind);
    if(!actions.includes(v.action)||entry.assetId!==v.assetId)throw fail('invalid_event');
    if(v.action==='set' ? (!opaque.test(v.assetId)||!SAFE_MIME.has(v.mime)) : (v.assetId!==null||v.mime!==null))throw fail('invalid_event');
    if(await slotKey(this.#vault,this.#root,v.videoId,v.kind)!==entry.slotId)throw fail('invalid_event');
    const prev=this.#rows.get(entry.slotId);
    if(prev && prev.version>=entry.version)return;
    if((prev?.version??0)+1!==entry.version)throw fail('event_gap');
    this.#rows.set(entry.slotId,{...v,version:entry.version});
  }
  async #pull() {
    for (let i=0;i<200;i++) {
      const result=await this.#transport.pull(this.#vault,this.#token,{after:this.#cursor,limit:PAGE});
      if(!Array.isArray(result.ops)||result.ops.length>PAGE||typeof result.more!=='boolean')throw fail('invalid_page');
      for(const row of result.ops){if(row.seq!==this.#cursor+1)throw fail('event_gap');await this.#accept(row);this.#cursor=row.seq;}
      if(result.cursor!==this.#cursor||result.more&&!result.ops.length)throw fail('invalid_page');
      if(!result.more)return;
    }
    throw fail('too_many_events');
  }
  async sync() {
    if(!this.#online){this.#state='offline';return this.snapshot();}
    if(this.#inFlight)return this.#inFlight;
    this.#inFlight=this.#run();
    try{return await this.#inFlight;}finally{this.#inFlight=null;}
  }
  async #run() {
    this.#state='syncing';
    try {
      await this.#pull();
      for(const [id,entry] of this.#pending){
        if(!this.#online){this.#state='offline';return this.snapshot();}
        if(this.#conflicts.has(id))continue;
        try{
          let accepted;
          try { accepted=await this.#transport.push(this.#vault,this.#token,entry.op); }
          catch(error){
            if(error?.code!=='asset_exists'||!entry.op.asset)throw error;
            // Distinct AES-GCM nonces can protect the same bytes. Authenticate the
            // immutable first object before retrying with a reference only.
            const id=entry.op.assetId;
            const existing=await this.#transport.getAsset(this.#vault,this.#token,id);
            const bytes=await unseal(this.#vault,this.#root,assetAAD(id),existing);
            if(imageMime(bytes)!==entry.value.mime||await assetKey(this.#vault,this.#root,bytes)!==id)throw fail('invalid_image');
            const {asset,...reference}=entry.op;
            accepted=await this.#transport.push(this.#vault,this.#token,reference);
          }
          if(accepted.opId!==entry.op.opId||accepted.slotId!==id)throw fail('invalid_event');
          // Do not skip unseen events by jumping the cursor. Pull authenticates the log in order.
          await this.#pull();
          if(this.#cursor<accepted.seq)throw fail('event_gap');
          this.#pending.delete(id);
        }catch(error){
          if(error?.code!=='conflict')throw error;
          this.#conflicts.set(id,{videoId:entry.value.videoId,kind:entry.value.kind,currentVersion:error.currentVersion});
        }
      }
      this.#lastSync=localTime();
      this.#state=this.#conflicts.size?'conflict':'synced';
      return this.snapshot();
    }catch(error){this.#state='error';throw error;}
  }
  async resolve(videoId,kind,choice) {
    slot(videoId,kind);
    if(!['keep-local','keep-remote'].includes(choice))throw fail('invalid');
    const id=await slotKey(this.#vault,this.#root,videoId,kind);
    if(!this.#pending.has(id)||!this.#conflicts.has(id)||this.#inFlight)throw fail('no_conflict');
    if(choice==='keep-local'){
      if(!this.#online)throw fail('offline');
      await this.#pull();
      const entry=this.#pending.get(id);
      const op={...entry.op,opId:randomToken(16),expectedVersion:this.#rows.get(id)?.version??0};
      op.body=await seal(this.#vault,this.#root,opAAD(op),jsonBytes(entry.value));
      this.#pending.set(id,{value:entry.value,op});
    }else this.#pending.delete(id);
    this.#conflicts.delete(id);
    this.#state=this.#conflicts.size?'conflict':'idle';
    return this.snapshot();
  }
  async getImage(videoId,kind) {
    slot(videoId,kind);
    const id=await slotKey(this.#vault,this.#root,videoId,kind);
    const item=this.#rows.get(id);
    if(!item?.assetId)return null;
    const cached=this.#imageCache.get(item.assetId);
    if(cached){
      if(cached.mime!==item.mime)throw fail('invalid_image');
      this.#imageCache.delete(item.assetId);this.#imageCache.set(item.assetId,cached);
      return {bytes:cached.bytes.slice(),mime:cached.mime};
    }
    if(!this.#online)throw fail('offline');
    const wrapped=await this.#transport.getAsset(this.#vault,this.#token,item.assetId);
    const bytes=await unseal(this.#vault,this.#root,assetAAD(item.assetId),wrapped);
    if(imageMime(bytes)!==item.mime || await assetKey(this.#vault,this.#root,bytes)!==item.assetId)throw fail('invalid_image');
    this.#remember(item.assetId,bytes,item.mime);
    return {bytes:bytes.slice(),mime:item.mime};
  }
  #remember(id,bytes,mime) {
    if(this.#imageCache.has(id))return;
    while(this.#imageCache.size>=24||this.#cacheBytes+bytes.byteLength>48*1024*1024){
      const first=this.#imageCache.keys().next().value;
      const old=this.#imageCache.get(first);
      if(!old)return;
      this.#imageCache.delete(first); this.#cacheBytes-=old.bytes.byteLength;
    }
    this.#imageCache.set(id,{bytes,mime});this.#cacheBytes+=bytes.byteLength;
  }
  // Checkpoint for the SAME trusted device only. Never write its root key or token to a file.
  // New devices recover the server-confirmed log with the separate recovery code.
  async checkpoint() {
    if(this.#inFlight)throw fail('busy');
    return seal(this.#vault,this.#root,['checkpoint',this.#device],jsonBytes([...this.#pending.values()].map(e=>e.op)));
  }
  async restoreCheckpoint(envelope) {
    if(this.#inFlight||this.#pending.size||this.#conflicts.size)throw fail('not_empty');
    const data=parse(await unseal(this.#vault,this.#root,['checkpoint',this.#device],envelope));
    if(!Array.isArray(data)||data.length>MAX_PENDING)throw fail('invalid_checkpoint');
    const next=new Map();
    for(const op of data){
      if(!shortId.test(op.opId)||!opaque.test(op.slotId)||!Number.isSafeInteger(op.expectedVersion)||op.expectedVersion<0||next.has(op.slotId))throw fail('invalid_checkpoint');
      const value=parse(await unseal(this.#vault,this.#root,opAAD(op),op.body));
      slot(value.videoId,value.kind);
      if(!actions.includes(value.action)||value.assetId!==op.assetId||await slotKey(this.#vault,this.#root,value.videoId,value.kind)!==op.slotId)throw fail('invalid_checkpoint');
      next.set(op.slotId,{value,op});
    }
    this.#pending=next;
    return this.snapshot();
  }
}
