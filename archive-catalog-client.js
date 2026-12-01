/* Public list only. Independent of the existing local videos, comments and settings. */
(function(root){
'use strict';
const C=root.LorianoCatalogCore,base=new URL('./',document.currentScript?.src||location.href);
const remote='https://loriano-playlist-sync.subinan0204.workers.dev/archive-catalog.json';
const local=new URL('archive-catalog.json',base).href;
const cacheName='loriano-public-catalog-v1:'+base.href,cacheKey=new URL('__last-good-archive-catalog-v1',base).href;
let current=null,source='unavailable',lastCheckFailed=false,pending=null,restoreDone=false;
function consider(input,kind){
 const next=C.validate(input);if(!C.accepts(next,current))return false;
 if(current&&Date.parse(next.value.updatedAt)===Date.parse(current.value.updatedAt)&&next.ids.size===current.ids.size&&kind!=='live')return true;
 current=next;source=kind;return true;
}
function restoreEmbedded(){try{const node=document.getElementById('loriano-catalog-fallback');if(node)consider(JSON.parse(node.textContent),'embedded');}catch{}}
async function restore(){if(restoreDone)return;restoreDone=true;restoreEmbedded();try{const cache=await caches.open(cacheName),response=await cache.match(cacheKey);if(response)consider(await response.json(),'cached');}catch{}}
async function remember(){try{const cache=await caches.open(cacheName);await cache.put(cacheKey,new Response(JSON.stringify(current.value),{headers:{'Content-Type':'application/json'}}));}catch{}}
async function fetchCatalog(url){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
 try{const response=await fetch(url,{cache:'no-store',credentials:'omit',signal:controller.signal});if(!response.ok)throw Error('Catalog temporarily unavailable');return {data:await response.json(),state:response.headers.get('X-Loriano-Catalog-State')};}finally{clearTimeout(timer);}
}
async function update(){
 await restore();
 try{
  const {data,state}=await fetchCatalog(remote);
  if(!['current','seed','stale'].includes(state))throw Error('Unexpected catalog endpoint');
  const accepted=consider(data,state==='current'?'live':state==='stale'?'cached':'static');
  if(!accepted)throw Error('Public catalog is older or incomplete');
  lastCheckFailed=state!=='current';await remember();return snapshot();
 }catch{
  lastCheckFailed=true;
  try{const {data}=await fetchCatalog(local);if(consider(data,'static'))await remember();}catch{}
  return snapshot();
 }
}
function refresh(){if(!pending)pending=update().finally(()=>{pending=null;});return pending;}
function snapshot(){return {videos:current?.value.videos.map(C.project)??null,channel:current?.value.channel??null,updatedAt:current?.value.updatedAt??null,source,stale:lastCheckFailed};}
restoreEmbedded();
root.LorianoPublicCatalog=Object.freeze({snapshot,refresh});
})(globalThis);
