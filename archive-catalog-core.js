/* Shared public catalog validation. No browser DB, storage, or network access. */
(function(root){
'use strict';
const CHANNEL='UCusi43_1xufJnixaugM4_Ng',UPLOADS='UUusi43_1xufJnixaugM4_Ng',EXCLUDED='F5jQv9RPmhE';
const idOk=id=>typeof id==='string'&&/^[\w-]{11}$/.test(id)&&id!==EXCLUDED;
const dateOk=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v));
function classify(w,h){return Number.isSafeInteger(w)&&w>0&&Number.isSafeInteger(h)&&h>0?(w>h?'long':'short'):'review';}
function proof(p){return p&&p.consistent!==false&&classify(p.width,p.height)!=='review'&&typeof p.source==='string'&&p.source.length>0&&p.source.length<=180&&dateOk(p.observedAt)?{width:p.width,height:p.height,source:p.source,observedAt:p.observedAt}:null;}
function validate(value){
 if(!value||value.schema!==1||value.channel?.id!==CHANNEL||value.channel?.uploadsId!==UPLOADS||typeof value.channel.title!=='string'||!Number.isSafeInteger(value.channel.subscriberCount)||value.channel.subscriberCount<0||typeof value.channel.hiddenSubscriberCount!=='boolean'||!dateOk(value.updatedAt)||!Array.isArray(value.videos)||value.videos.length<576||value.videos.length>20000||value.total!==value.videos.length)throw Error('Invalid public catalog header');
 const ids=new Set();
 for(const v of value.videos){
  if(!v||!idOk(v.id)||ids.has(v.id)||v.sample!==false||typeof v.title!=='string'||!v.title||typeof v.description!=='string'||!dateOk(v.publishedAt)||!dateOk(v.statsUpdatedAt)||!Array.isArray(v.tags)||!v.tags.every(t=>typeof t==='string')||!['duration','views','likes','comments'].every(k=>Number.isSafeInteger(v[k])&&v[k]>=0))throw Error('Invalid public video row');
  const url=new URL(v.thumbnail);if(url.protocol!=='https:'||url.hostname!=='i.ytimg.com'||!url.pathname.startsWith('/vi/'+v.id+'/')||url.username||url.password)throw Error('Invalid thumbnail');
  if(v.aspectEvidence!==null&&!proof(v.aspectEvidence))throw Error('Invalid aspect evidence');
  ids.add(v.id);
 }
 return Object.freeze({value,ids});
}
function accepts(next,current){return !current||(Date.parse(next.value.updatedAt)>=Date.parse(current.value.updatedAt)&&[...current.ids].every(id=>next.ids.has(id)));}
function seconds(v){const m=String(v||'').match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);return m?Math.round(Number(m[1]||0)*86400+Number(m[2]||0)*3600+Number(m[3]||0)*60+Number(m[4]||0)):0;}
function fromYouTube(item,when,p){const s=item?.snippet||{},t=s.thumbnails||{},n=item?.statistics||{};
 if(!idOk(item?.id)||s.channelId!==CHANNEL||!dateOk(s.publishedAt)||typeof s.title!=='string'||!s.title||s.title==='Private video'||s.title==='Deleted video')throw Error('Unexpected channel or video metadata');
 const numeric=x=>Number.isSafeInteger(Number(x))&&Number(x)>=0?Number(x):0;
 let thumbnail;for(const k of ['maxres','standard','high','medium','default']){const u=t[k]?.url;if(typeof u!=='string')continue;try{const z=new URL(u);if(z.origin==='https://i.ytimg.com'&&z.pathname.startsWith('/vi/'+item.id+'/')){thumbnail=z.href;break;}}catch{}}
 return {id:item.id,title:s.title,description:typeof s.description==='string'?s.description:'',publishedAt:s.publishedAt,thumbnail:thumbnail||'https://i.ytimg.com/vi/'+item.id+'/mqdefault.jpg',duration:seconds(item.contentDetails?.duration),views:numeric(n.viewCount),likes:numeric(n.likeCount),comments:numeric(n.commentCount),tags:Array.isArray(s.tags)?s.tags.filter(x=>typeof x==='string'):[],sample:false,statsUpdatedAt:when,aspectEvidence:proof(p)};
}
function project(v){const p=proof(v.aspectEvidence),videoType=p?classify(p.width,p.height):'review';return {...v,aspectEvidence:p,videoType,shorts:videoType==='review'?null:videoType==='short'};}
root.LorianoCatalogCore=Object.freeze({CHANNEL,UPLOADS,EXCLUDED,idOk,dateOk,classify,proof,validate,accepts,fromYouTube,project});
})(globalThis);
