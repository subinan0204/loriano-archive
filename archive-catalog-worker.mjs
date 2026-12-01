import './archive-catalog-core.js';
import seed from './archive-catalog.json' with {type:'json'};
const C=globalThis.LorianoCatalogCore;
const SEED=C.validate(seed);
const KEY='loriano-archive:catalog:v1', FAILURE='loriano-archive:failure:v1';
const TESTABLE_ORIGIN='https://subinan0204.github.io';
const apiOrigin='https://www.googleapis.com/youtube/v3/';
let active=null;
async function stored(env){
 const raw=await env.PLAYLIST_KV?.get(KEY);
 if(!raw)return SEED;
 const candidate=C.validate(JSON.parse(raw));
 if(!C.accepts(candidate,SEED))throw Error('Catalog checkpoint regressed');
 return candidate;
}
async function youtube(env,resource,params,request=fetch){
 if(!env.YOUTUBE_API_KEY)throw Error('YouTube configuration missing');
 const url=new URL(resource,apiOrigin);
 for(const [k,v] of Object.entries(params))if(v)url.searchParams.set(k,v);
 url.searchParams.set('key',env.YOUTUBE_API_KEY);
 const r=await request(url,{signal:AbortSignal.timeout(4500),redirect:'error'});
 if(!r.ok)throw Error('YouTube refresh request failed');
 const body=await r.json();if(body.error||!Array.isArray(body.items))throw Error('Invalid YouTube refresh response');
 return body;
}
// Optional owner OAuth uses server-only credentials. A failed credential lookup does not block ordinary metadata.
async function ownerProofs(env,ids,when,request){
 const result=new Map();if(!ids.length||!env.OWNER_YOUTUBE_CLIENT_ID||!env.OWNER_YOUTUBE_CLIENT_SECRET||!env.OWNER_YOUTUBE_REFRESH_TOKEN)return result;
 try{
  const reply=await request('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env.OWNER_YOUTUBE_CLIENT_ID,client_secret:env.OWNER_YOUTUBE_CLIENT_SECRET,refresh_token:env.OWNER_YOUTUBE_REFRESH_TOKEN,grant_type:'refresh_token'}),signal:AbortSignal.timeout(4500),redirect:'error'});
  if(!reply.ok)return result;const {access_token:token}=await reply.json();if(typeof token!=='string'||!token)return result;
  const url=new URL('videos',apiOrigin);url.searchParams.set('part','fileDetails');url.searchParams.set('id',ids.slice(0,50).join(','));
  const response=await request(url,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(4500),redirect:'error'});if(!response.ok)return result;
  const body=await response.json();if(!Array.isArray(body.items))return result;
  for(const row of body.items){
   if(!ids.includes(row?.id))continue;
   const valid=(row?.fileDetails?.videoStreams||[]).flatMap(v=>{
    if(!['none','clockwise','counterClockwise','upsideDown'].includes(v.rotation)||!Number.isSafeInteger(v.widthPixels)||!Number.isSafeInteger(v.heightPixels)||v.widthPixels<=0||v.heightPixels<=0)return [];
    // If encoding and declared display ratios disagree, it may use non-square pixels. Do not infer in that case.
    if(Number(v.aspectRatio)>0&&Math.abs(v.aspectRatio/(v.widthPixels/v.heightPixels)-1)>0.02)return [];
    const turn=['clockwise','counterClockwise'].includes(v.rotation);
    return [{width:turn?v.heightPixels:v.widthPixels,height:turn?v.widthPixels:v.heightPixels,source:'YouTube owner fileDetails, corrected for rotation',observedAt:when}];
   });
   if(valid.length&&(row.fileDetails.videoStreams.length===valid.length)&&valid.every(p=>C.classify(p.width,p.height)===C.classify(valid[0].width,valid[0].height)))result.set(row.id,valid[0]);
  }
 }catch{/* Keep review status when no reliable measurement is available. */}
 return result;
}
export async function refreshArchiveCatalog(env,{request=fetch,now=Date.now(),force=false}={}){
 if(!env.PLAYLIST_KV?.put)throw Error('Catalog storage is not bound');
 const current=await stored(env),previous=current.value;
 if(!force&&now-Date.parse(previous.updatedAt)<18*60000)return previous;
 const when=new Date(now).toISOString();
 const newIds=new Set();let pageToken,foundAnchor=false;
 try{
  // Read only the upload head, with a small paging cap. Refuse to fill gaps by full re-collection.
  for(let page=0;page<3;page++){
   const result=await youtube(env,'playlistItems',{part:'contentDetails',playlistId:C.UPLOADS,maxResults:50,pageToken},request);
   for(const item of result.items){
    const id=item?.contentDetails?.videoId;if(id===C.EXCLUDED)continue;
    if(!C.idOk(id))throw Error('Invalid upload ID');
    if(current.ids.has(id)){foundAnchor=true;continue;}
    newIds.add(id);
   }
   if(foundAnchor||!result.nextPageToken)break;pageToken=result.nextPageToken;
  }
  if(!foundAnchor)throw Error('No known upload anchor within the incremental window');
  if(newIds.size>100)throw Error('Incremental window is too large');
  const ordered=[...previous.videos].sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));
  const older=ordered.slice(35),offset=(Number.isSafeInteger(previous.refreshOffset)&&previous.refreshOffset>=0?previous.refreshOffset:0)%Math.max(1,older.length);
  const recent=ordered.slice(0,35),rotated=older.slice(offset).concat(older.slice(0,offset)).slice(0,45);
  const ids=[...new Set([...newIds,...recent.map(v=>v.id),...rotated.map(v=>v.id)])];
  const rows=new Map(previous.videos.map(v=>[v.id,v]));
  const allowed=new Set(ids),found=new Map();
  for(let at=0;at<ids.length;at+=50){
   const reply=await youtube(env,'videos',{part:'snippet,contentDetails,statistics,status',id:ids.slice(at,at+50).join(',')},request);
   for(const row of reply.items){
    if(!allowed.has(row?.id)||found.has(row.id)||row?.snippet?.channelId!==C.CHANNEL)throw Error('Unexpected video detail reply');
    found.set(row.id,row);
   }
  }
  const channel=await youtube(env,'channels',{part:'snippet,contentDetails,statistics',id:C.CHANNEL},request);
  const channelRow=channel.items[0];if(channel.items.length!==1||channelRow?.id!==C.CHANNEL||channelRow.contentDetails?.relatedPlaylists?.uploads!==C.UPLOADS)throw Error('Unexpected channel info');
  const need=[...newIds,...ordered.filter(v=>!v.aspectEvidence).map(v=>v.id)];
  const proofs=await ownerProofs(env,[...new Set(need)].slice(0,50),when,request);
  for(const [id,v] of found){
   if(v.status?.privacyStatus!=='public'||v.snippet?.liveBroadcastContent==='upcoming'||v.snippet?.liveBroadcastContent==='live')continue;
   const before=rows.get(id),after=C.fromYouTube(v,when,before?.aspectEvidence||proofs.get(id));
   if(before){if(v.statistics?.viewCount==null)after.views=before.views;if(v.statistics?.likeCount==null)after.likes=before.likes;if(v.statistics?.commentCount==null)after.comments=before.comments;}
   rows.set(id,after);
  }
  for(const [id,proof] of proofs)if(rows.has(id)&&!rows.get(id).aspectEvidence)rows.set(id,{...rows.get(id),aspectEvidence:proof});
  const next={schema:1,updatedAt:when,channel:{...previous.channel,title:channelRow.snippet?.title||previous.channel.title,hiddenSubscriberCount:!!channelRow.statistics?.hiddenSubscriberCount,subscriberCount:Number(channelRow.statistics?.subscriberCount??previous.channel.subscriberCount)},total:rows.size,refreshOffset:(offset+45)%Math.max(1,older.length),videos:[...rows.values()].sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)||a.id.localeCompare(b.id))};
  const nextValidated=C.validate(next);if(!C.accepts(nextValidated,current))throw Error('Catalog publication guard failed');
  // A single KV value is the complete published version. No partial writes, no deletion and no mini-player key changes.
  await env.PLAYLIST_KV.put(KEY,JSON.stringify(next));
  return next;
 }catch(error){
  try{await env.PLAYLIST_KV.put(FAILURE,when,{expirationTtl:86400});}catch{}
  throw error;
 }
}
export function runArchiveRefresh(env,options){if(active)return active;active=refreshArchiveCatalog(env,options).finally(()=>{active=null;});return active;}
const headers={'Access-Control-Allow-Origin':TESTABLE_ORIGIN,'Access-Control-Expose-Headers':'X-Loriano-Catalog-State','Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
export async function archiveCatalogHttp(request,env){
 const url=new URL(request.url);
 if(url.pathname==='/archive-catalog.json'&&request.method==='GET'){
  let data=SEED.value,status='seed';
  try{const result=await stored(env);data=result.value;const failed=await env.PLAYLIST_KV?.get(FAILURE);status=failed&&Date.parse(failed)>Date.parse(data.updatedAt)?'stale':result===SEED?'seed':'current';}catch{status='stale';}
  return new Response(JSON.stringify(data),{headers:{...headers,'X-Loriano-Catalog-State':status}});
 }
 if(url.pathname==='/api/archive/sync'&&request.method==='POST'){
  if(!env.ADMIN_TOKEN||request.headers.get('Authorization')!=='Bearer '+env.ADMIN_TOKEN)return new Response('{"error":"Unauthorized"}',{status:401,headers});
  try{const data=await runArchiveRefresh(env);return new Response(JSON.stringify({ok:true,total:data.total,updatedAt:data.updatedAt}),{headers});}
  catch{return new Response('{"error":"Archive refresh failed; last good catalog retained"}',{status:502,headers});}
 }
 return null;
}
