import {openDesign, readDesign, searchVideos, keyFor, titleKey, prepareAsset, addAsset, linkAsset, linkReviewedAssets, unlinkAsset, deleteUnlinked, makeBackup, restoreEmpty} from './design-archive-store.js?v=design3';
import {matchCandidates, reviewRows, reviewCsv, fileConfidence} from './design-archive-review.js';
import {fetchPlaylist, readCachedPlaylist, saveCachedPlaylist, playlistVideos} from './design-archive-playlist.js';

const $ = id => document.getElementById(id);
const names = {thumb: '로컬 썸네일', cover: '커버아트'};
const sections = ['videos','library','review'];
const state = {db: null, videos: [], snapshot: null, refreshing: false, refreshedAt: 0, assets: new Map(), links: new Map(), busy: false, tab: 'videos', pages: {videos: 0, library: 0, review: 0}, urls: [], upload: null, match: null, review: null, selected: new Set()};
const updates = typeof BroadcastChannel === 'function' ? new BroadcastChannel('loriano-design-archive-v1') : null;
const dateLabel = v => /^\d{4}-\d\d-\d\d/.test(v.date) ? v.date.slice(0,10) : '';
function node(tag, className, content) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (content !== undefined) el.textContent = content;
  return el;
}
function button(label, action, options = {}) {
  const el = node('button', options.className, label);
  el.type = 'button';
  if (options.disabled) el.disabled = true;
  if (options.label) el.setAttribute('aria-label', options.label);
  el.addEventListener('click', action);
  return el;
}
const controls = ['persist','export','restore','import-thumb','import-cover'];
const canWrite = () => state.db && !state.busy;
const canLink = () => canWrite() && Boolean(state.snapshot);
const hasVideo = id => state.videos.some(v => v.id === id);
function requireVideo(id) { if (!hasVideo(id)) throw new Error('지정 재생목록에 더 이상 없는 영상입니다. 연결은 바뀌지 않았습니다.'); }
function notice(text, error = false) { $('status').classList.toggle('error', error); $('status').textContent = text; }
function explain(error) { return error?.name === 'QuotaExceededError' ? '이 브라우저의 저장 공간이 부족합니다. 기존 자료는 유지됩니다.' : error?.message || '작업을 마치지 못했습니다.'; }
async function load() {
  const {assets, links} = await readDesign(state.db);
  state.assets = new Map(assets.filter(a => a.kind === 'thumb' || a.kind === 'cover').map(a => [a.id,a]));
  state.links = new Map(links.map(l => [l.key,l]));
  state.review = null;
}
async function work(message, action) {
  if (!canWrite()) return;
  state.busy = true; notice(message); render();
  let wrote = false;
  try { const result = await action(); wrote = true; if (result) notice(result); }
  catch (e) { notice(explain(e), true); }
  finally {
    try { await load(); } catch (e) { notice(explain(e), true); }
    if (wrote) updates?.postMessage('updated');
    state.busy = false; render();
  }
}
function ask(title, text) {
  const dialog = $('decision');
  $('decision-title').textContent = title; $('decision-text').textContent = text;
  dialog.returnValue = 'cancel'; dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), {once: true}));
}
$('decision-cancel').addEventListener('click', () => $('decision').close('cancel'));
$('decision-confirm').addEventListener('click', () => $('decision').close('confirm'));
$('match-close').addEventListener('click', () => $('match').close());
$('zoom-close').addEventListener('click', () => $('zoom').close());
let zoomURL;
function zoom(title, asset, remote) {
  $('zoom-label').textContent = title;
  $('zoom-image').alt = title;
  if (asset) zoomURL = URL.createObjectURL(asset.blob);
  $('zoom-image').src = zoomURL || remote;
  $('zoom').showModal();
}
$('zoom').addEventListener('close', () => { $('zoom-image').removeAttribute('src'); if (zoomURL) URL.revokeObjectURL(zoomURL); zoomURL = undefined; });
function media(title, kind, asset, remote) {
  const cls = `media ${kind === 'thumb' ? 'wide' : ''}`;
  if (!asset && !remote) return node('div', cls+' empty', '커버아트 미등록');
  const frame = button('', () => zoom(title, asset, remote), {className: cls, label: `${title} 확대`});
  const img = node('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
  let url = remote;
  if (asset) { url = URL.createObjectURL(asset.blob); state.urls.push(url); }
  img.addEventListener('error', () => { frame.replaceChildren(document.createTextNode('이미지 표시 불가')); frame.disabled = true; });
  const icon = node('span','media-zoom','⌕'); icon.setAttribute('aria-hidden','true');
  img.src = url; frame.append(img,icon); return frame;
}
function choose(kind, video) {
  if (video ? !canLink() : !canWrite()) return;
  const input = $('files'); input.multiple = !video; input.value = '';
  state.upload = {kind, video, expected: video ? state.links.get(keyFor(video.id, kind))?.assetId ?? null : null};
  input.click();
}
$('files').addEventListener('change', () => {
  const pending = state.upload, files = [...$('files').files];
  state.upload = null; $('files').value = '';
  if (!pending || !files.length || (pending.video && !canLink())) return;
  const {kind, video, expected} = pending;
  work('복사본을 확인하고 저장 중…', async () => {
    if (video) {
      const asset = await prepareAsset(files[0], kind);
      requireVideo(video.id);
      await linkAsset(state.db, video.id, kind, expected, {asset});
      return expected ? '교체했습니다. 이전 복사본은 미연결 이미지에 남아 있습니다.' : '이미지 복사본을 등록하고 영상에 연결했습니다.';
    }
    let success = 0, failed = 0, first = '';
    for (const file of files) {
      try { await addAsset(state.db, await prepareAsset(file, kind)); success++; }
      catch (e) { failed++; first ||= explain(e); }
      notice(`${success + failed}/${files.length}개 확인 중…`);
    }
    if (!success && failed) throw new Error(`저장한 이미지가 없습니다. ${first}`);
    return `${success}개 복사본 등록${failed ? `, ${failed}개 실패 (${first})` : ' 완료'}. 자동으로 연결하지 않았습니다.`;
  });
});
function connectionButtons(v, kind, asset, key) {
  const box = node('div','actions');
  if (!state.snapshot) return box;
  const name = names[kind];
  box.append(button(asset ? '교체' : '등록', () => choose(kind, v), {label: `${name} ${asset ? '교체' : '등록'}`, disabled: !canLink()}));
  if (asset) {
    box.append(button('연결 해제', async () => {
      if (await ask('영상 연결 해제', '이 영상과의 연결만 해제합니다. 저장된 복사본은 미연결 이미지에서 다시 찾을 수 있습니다.')) work('연결 해제 중…', async () => { await unlinkAsset(state.db,key,asset.id); return '영상 연결을 해제했습니다. 복사본은 보존했습니다.'; });
    }, {label: `${name} 연결 해제`, disabled: !canLink()}));
    box.append(button('삭제', async () => {
      if (await ask('등록 복사본 삭제', '이 영상의 연결과 이 보관함에 저장한 이미지 복사본을 삭제합니다. 디스크의 원본은 지우지 않습니다.')) work('복사본 삭제 중…', async () => { await unlinkAsset(state.db,key,asset.id,true); return '연결과 등록 복사본을 삭제했습니다.'; });
    }, {label: `${name} 삭제`, disabled: !canLink()}));
  }
  return box;
}
function videoCard(v) {
  const card = node('article','card');
  const title = node('div','card-top'), chips = node('div','card-chips');
  const cover = state.assets.get(state.links.get(keyFor(v.id,'cover'))?.assetId);
  chips.append(node('span',cover?'chip ready':'chip missing',cover?'커버 등록됨':'커버 미등록'));
  title.append(node('h3',null,v.title),chips);
  card.append(title,node('p','context',[v.number ? `#${v.number}` : '번호 미확인',dateLabel(v),`YouTube ID: ${v.id}`].filter(Boolean).join(' · '))); 
  const pair = node('div','pair');
  for (const kind of ['thumb','cover']) {
    const key = keyFor(v.id,kind), asset = state.assets.get(state.links.get(key)?.assetId);
    const slot = node('div','slot');
    const heading = kind === 'thumb' ? 'YouTube 썸네일' : names[kind];
    const caption = node('h4',null,heading);
    let frame = media(`${v.title} ${heading}`,kind,kind === 'cover' ? asset : undefined,kind === 'thumb' ? v.thumb : undefined);
    slot.append(caption, frame, connectionButtons(v,kind,asset,key));
    if (asset && kind === 'thumb') {
      let showingCopy = false;
      const initial = frame;
      let copyFrame;
      const toggle = button('로컬 썸네일 보기', () => {
        showingCopy = !showingCopy;
        const label = showingCopy ? names.thumb : heading;
        if (showingCopy && !copyFrame) copyFrame = media(`${v.title} ${names.thumb}`,kind,asset);
        const nextFrame = showingCopy ? copyFrame : initial;
        frame.replaceWith(nextFrame); frame = nextFrame;
        caption.textContent = label;
        toggle.textContent = showingCopy ? 'YouTube 썸네일 보기' : '로컬 썸네일 보기';
      });
      slot.append(toggle);
    }
    pair.append(slot);
  }
  card.append(pair); return card;
}
const suggestions = asset => matchCandidates(asset.name,state.videos);
function openMatch(asset) {
  if (!canLink()) return;
  state.match = asset; $('match-title').textContent = `영상 선택: ${asset.name}`;
  $('match-hint').textContent = '일치 후보도 자동 연결되지 않습니다. 제목, 번호, 날짜, 영상 ID를 확인해 직접 선택해 주세요.';
  $('match-search').value = ''; showMatches(); $('match').showModal();
}
function showMatches() {
  const a = state.match;
  if (!a) return;
  const q = $('match-search').value.trim(), hints = suggestions(a);
  const entries = q ? searchVideos(state.videos,q).map(v => ({v, reason: hints.find(h => h.v.id === v.id)?.reason})) : hints;
  $('match-count').textContent = entries.length ? `${entries.length}개${entries.length > 40 ? ' 중 처음 40개만 표시. 검색어를 좁혀 주세요.' : ' 표시'}` : '후보가 없습니다. 제목 또는 번호를 입력해 직접 찾을 수 있습니다.';
  $('match-list').replaceChildren(...entries.slice(0,40).map(({v,reason}) => button([v.title,v.number ? `#${v.number}` : '',dateLabel(v),v.id,reason].filter(Boolean).join(' · '), async () => {
    if (!canLink() || !hasVideo(v.id)) return;
    const expected = state.links.get(keyFor(v.id,a.kind))?.assetId ?? null;
    $('match').close();
    if (!(await ask(expected ? '기존 연결 교체' : '영상에 연결', `${a.name} → ${v.title} (${v.id})${expected ? '\n이전에 연결된 복사본은 미연결 이미지로 이동합니다.' : ''}`))) return;
    work('연결 중…', async () => { requireVideo(v.id); await linkAsset(state.db,v.id,a.kind,expected,{assetId:a.id}); return '확인한 영상에 복사본을 연결했습니다.'; });
  })));
}
$('match-search').addEventListener('input', showMatches);
function assetCard(asset) {
  const card = node('article','card'), actions = node('div','actions');
  card.append(node('h3',null,asset.name), node('p','context',names[asset.kind]));
  const image = media(asset.name,asset.kind,asset); image.classList.add('library-media'); card.append(image);
  actions.append(button('영상에 연결', () => openMatch(asset), {disabled: !canLink()}));
  actions.append(button('복사본 삭제', async () => {
    if (await ask('등록 복사본 삭제', `${asset.name}의 보관함 복사본을 삭제합니다. 디스크의 원본은 지우지 않습니다.`)) work('복사본 삭제 중…', async () => { await deleteUnlinked(state.db,asset.id); return '등록 복사본을 삭제했습니다.'; });
  }, {disabled: !canWrite()}));
  card.append(actions); return card;
}
function pageCards(tab, rows, draw, gridId, countId, pagesId, total) {
  const size = 12, pages = Math.max(1,Math.ceil(rows.length/size)), page = state.pages[tab] = Math.min(state.pages[tab],pages-1);
  $(gridId).replaceChildren(...rows.slice(page*size,(page+1)*size).map(draw));
  $(countId).textContent = rows.length ? `전체 ${total}개 중 ${rows.length}개 · ${page*size+1}–${Math.min((page+1)*size,rows.length)} 표시` : total ? `검색 또는 필터에 맞는 항목이 없습니다. (전체 ${total}개)` : '표시할 항목이 없습니다.';
  const pager = $(pagesId); pager.replaceChildren();
  if (pages > 1) {
    const change = delta => { state.pages[tab] += delta; render(); $(pagesId).querySelector(delta > 0 ? 'button:last-child:not(:disabled)' : 'button:first-child:not(:disabled)')?.focus(); };
    pager.append(button('이전 페이지', () => change(-1), {disabled: page === 0}), node('span',null,`${page+1} / ${pages}`), button('다음 페이지', () => change(1), {disabled: page+1 === pages}));
  }
}
function rowsForReview() { return state.review ??= reviewRows(state.assets.values(),state.videos,state.links); }
const allowedReviewFiles = rows => rows.flatMap(r=>r.files).filter(f=>f.eligible);
function reviewControls(rows) {
  const allowed = new Set(allowedReviewFiles(rows).map(f=>f.asset.id));
  for (const id of state.selected) if (!allowed.has(id)) state.selected.delete(id);
  const count = state.selected.size;
  $('review-csv').disabled = !rows.length || !state.snapshot;
  $('review-clear').disabled = !count || state.busy;
  $('review-confirm').disabled = !count || !canLink();
  $('review-confirm').textContent = '선택한 항목 확인 ('+count+')';
}
function reviewCard(row) {
  const card = node('article','review-row');
  card.append(node('h3',null,row.video?.title || '곡 확인이 필요한 이미지'));
  if (row.video) card.append(node('p',null,[row.video.number ? '#'+row.video.number : '번호 미확인','YouTube ID: '+row.video.id].join(' · ')));
  const grid = node('div','review-files');
  for (const file of row.files) {
    const {asset,candidates,best,eligible}=file;
    const col=node('div','review-file');
    col.append(node('span','chip',names[asset.kind]),node('h4',null,asset.name),node('p',null,fileConfidence(file)));
    col.append(node('p',null,best?.reason || (candidates.length ? candidates.map(({v})=>[v.number?'#'+v.number:'',v.title,v.id].filter(Boolean).join(' · ')).join(' / ') : '파일명만으로 후보를 확인하지 못했습니다.')));
    col.append(button('이미지 확대',()=>zoom(asset.name,asset),{label:asset.name+' 확대'}));
    if (eligible) {
      const label = node('label'); const box = node('input'); box.type='checkbox'; box.checked=state.selected.has(asset.id); box.disabled=!canLink()||(state.selected.size>=500&&!box.checked);
      box.setAttribute('aria-label',asset.name+' 연결 선택');
      box.addEventListener('change',()=>{ if (box.checked && state.selected.size<500) state.selected.add(asset.id); else {box.checked=false; state.selected.delete(asset.id);} reviewControls(rowsForReview()); });
      label.append(box,document.createTextNode('이 이미지 선택')); col.append(label);
    } else col.append(button('영상 직접 확인',()=>openMatch(asset),{disabled:!canLink()}));
    grid.append(col);
  }
  card.append(grid); return card;
}
function renderReview() {
  const rows=rowsForReview(); reviewControls(rows);
  const term=titleKey($('review-search').value), filter=$('review-filter').value;
  const number=term.match(/^#?(\d{1,4})(?:번)?$/)?.[1];
  const matchesTerm = f => !term || titleKey(f.asset.name).includes(term) || f.candidates.some(({v}) =>
    (number && v.number===Number(number)) || titleKey(v.title).includes(term) || v.id.toLowerCase()===term);
  const matches=rows.map(r=>({...r,files:r.files.filter(f=>filter==='all'||(filter==='choose'?f.eligible:!f.eligible))}))
    .filter(r=>r.files.length && r.files.some(matchesTerm));
  pageCards('review',matches,reviewCard,'review-grid','review-count','review-pages',rows.length);
  if (!rows.length) $('review-count').textContent = state.snapshot ? '이 브라우저에 검토할 미연결 이미지가 없습니다.' : '지정 재생목록을 확인하면 후보를 검토할 수 있습니다.';
  else $('review-count').textContent += ' · 미연결 이미지 '+rows.reduce((n,r)=>n+r.files.length,0)+'장';
}
$('review-clear').addEventListener('click',()=>{state.selected.clear();renderReview();});
$('review-csv').addEventListener('click',()=>{
  const rows=rowsForReview(); if (!rows.length || !state.snapshot) return;
  const blob=new Blob([reviewCsv(rows)],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob), a=node('a'); a.href=url; a.download='LORIANO-review.csv'; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),60000);
});
$('review-confirm').addEventListener('click',async()=>{
  if (!canLink()) return;
  const selected=allowedReviewFiles(rowsForReview()).filter(f=>state.selected.has(f.asset.id));
  if (!selected.length) return;
  const summary=selected.slice(0,6).map(f=>f.asset.name+' → '+f.best.v.title+' ('+f.best.v.id+')').join('\n');
  if (!(await ask('선택한 '+selected.length+'장 연결 확인','선택한 복사본만 연결합니다. 기존 연결은 교체하지 않습니다.\n\n'+summary+(selected.length>6?'\n외 '+(selected.length-6)+'장 (이전에 선택한 항목)':'')))) return;
  work('선택한 이미지 연결 중…',async()=>{
    const still=new Map(allowedReviewFiles(rowsForReview()).map(f=>[f.asset.id,f.best.v.id]));
    const items=selected.map(({asset,best})=>{requireVideo(best.v.id);if(still.get(asset.id)!==best.v.id)throw Error('후보가 변경되어 연결하지 않았습니다. 다시 검토해 주세요.');return {videoId:best.v.id,kind:asset.kind,assetId:asset.id};});
    await linkReviewedAssets(state.db,items);
    for(const i of items)state.selected.delete(i.assetId);
    return items.length+'장 연결을 저장했습니다.';
  });
});

function render() {
  for (const url of state.urls) URL.revokeObjectURL(url);
  state.urls = [];
  const tabs = ['tab-videos','tab-library','tab-review'];
  sections.forEach((id,i) => { $(id).hidden = id !== state.tab; $(tabs[i]).setAttribute('aria-pressed',String(id === state.tab)); });
  for (const id of controls) $(id).disabled = !canWrite();
  if (canWrite()) {
    $('persist').disabled = typeof navigator.storage?.persist !== 'function';
    $('export').disabled = !state.assets.size;
    $('restore').disabled = Boolean(state.assets.size || state.links.size);
  }
  if (state.tab === 'videos') {
    const filter = $('filter').value;
    const registered = (v,kind) => state.assets.has(state.links.get(keyFor(v.id,kind))?.assetId);
    const rows = searchVideos(state.videos,$('search').value).filter(v => filter === 'all' || (filter === 'both' ? registered(v,'thumb') && registered(v,'cover') : !registered(v,filter)));
    pageCards('videos',rows,videoCard,'video-grid','video-count','video-pages',state.videos.length);
  } else if (state.tab==='review') {
    renderReview();
  } else {
    const tab = state.tab;
    const linked = new Set([...state.links.values()].map(l => l.assetId));
    const all = [...state.assets.values()].filter(a => !linked.has(a.id));
    all.sort((a,b) => b.added-a.added || a.name.localeCompare(b.name, 'ko'));
    const rows = all.filter(a => titleKey(a.name).includes(titleKey($('file-search').value)));
    pageCards(tab,rows,assetCard,`${tab}-grid`,`${tab}-count`,`${tab}-pages`,all.length);
  }
  for (const part of sections.filter(s => s !== state.tab)) $(`${part === 'videos' ? 'video' : part}-grid`).replaceChildren();
}
for (const [id,tab] of [['tab-videos','videos'],['tab-library','library'],['tab-review','review']]) $(id).addEventListener('click', () => {state.tab = tab; render();});
for (const [id,event,tab] of [['search','input','videos'],['filter','change','videos'],['file-search','input','library'],['review-search','input','review'],['review-filter','change','review']]) $(id).addEventListener(event, () => {state.pages[tab] = 0; render();});
for (const kind of ['thumb','cover']) $(`import-${kind}`).addEventListener('click', () => choose(kind));
const stampKst = value => new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
function applyPlaylist(next) {
  if (!next || (state.snapshot && Date.parse(next.updatedAt) <= Date.parse(state.snapshot.updatedAt))) return false;
  state.snapshot = next; state.videos = playlistVideos(next); state.review = null; state.selected.clear(); return true;
}
function sourceStatus(failed = false, cachingFailed = false) {
  const s = state.snapshot;
  const source = $('source');
  source.closest('.notice').dataset.state = !s ? (failed?'error':'loading') : failed || Date.now()-Date.parse(s.updatedAt)>26*60*60*1000 ? 'cached' : 'ready';
  if (!s) { source.textContent = failed ? '지정 재생목록을 확인할 수 없습니다. 보존된 목록이 없어 다른 목록으로 대체하지 않습니다.' : '지정 재생목록을 확인 중…'; return; }
  const parts = ['지정 재생목록 ' + s.count + '개', 'YouTube 동기화 ' + stampKst(s.updatedAt) + ' (한국 시간)'];
  if (failed) parts.push('요청 실패 · 마지막 정상 목록 유지');
  else if (Date.now() - Date.parse(s.updatedAt) > 26 * 60 * 60 * 1000) parts.push('서버 갱신 지연 · 확인된 목록 표시');
  if (cachingFailed) parts.push('브라우저에 목록을 저장하지 못했습니다');
  source.textContent = parts.join(' · ');
}
async function refreshPlaylist() {
  if (state.refreshing || state.busy || ['decision','match','zoom'].some(id => $(id).open)) return;
  state.refreshing = true; state.refreshedAt = Date.now(); $('refresh-playlist').disabled = true;
  try {
    const incoming = await fetchPlaylist();
    let accepted = incoming, cachingFailed = false;
    try { accepted = saveCachedPlaylist(incoming); } catch { cachingFailed = true; }
    if (applyPlaylist(accepted)) render();
    sourceStatus(false, cachingFailed);
  } catch { if (applyPlaylist(readCachedPlaylist())) render(); sourceStatus(true); }
  finally { state.refreshing = false; $('refresh-playlist').disabled = false; }
}
$('refresh-playlist').addEventListener('click', refreshPlaylist);
const revisit = () => { if (!document.hidden && Date.now() - state.refreshedAt > 60_000) refreshPlaylist(); };
document.addEventListener('visibilitychange', revisit);
window.addEventListener('online', refreshPlaylist);
setInterval(() => { if (!document.hidden) refreshPlaylist(); }, 5 * 60_000);
$('persist').addEventListener('click', async () => {
  try { const granted = await navigator.storage.persist(); notice(granted ? '브라우저가 자동 공간 정리에서 이 사이트를 보호합니다. 사이트 데이터 직접 삭제에는 적용되지 않습니다.' : '브라우저가 보존 요청을 허용하지 않았습니다. 로컬 백업을 권장합니다.'); }
  catch (e) { notice(explain(e),true); }
});
$('export').addEventListener('click', async () => {
  if (!state.db || state.busy) return;
  if (!(await ask('디자인 데이터 로컬 백업','등록 복사본과 영상 연결만 담습니다. 백업 파일은 암호화되지 않으니 개인 위치에 보관하고 공개 저장소에 올리지 마세요.'))) return;
  try {
    const file = await makeBackup(state.db);
    const href = URL.createObjectURL(file);
    const link = document.createElement('a'); link.href = href;
    link.download = `loriano-${new Date().toISOString().slice(0,10)}.loriano-design`;
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(href), 60_000);
    notice('디자인 백업의 브라우저 다운로드를 요청했습니다. 다운로드 폴더를 확인해 주세요.');
  } catch (e) { notice(explain(e),true); }
});
$('restore').addEventListener('click', () => { if (canWrite()) { $('backup-file').value = ''; $('backup-file').click(); } });
$('backup-file').addEventListener('change', async () => {
  const file = $('backup-file').files[0]; $('backup-file').value = '';
  if (!file || !(await ask('디자인 보관함 복구','선택한 백업을 빈 디자인 보관함에만 복구합니다. 개인 영상·댓글 데이터는 변경하지 않습니다.'))) return;
  work('백업 파일을 검증하고 있습니다…', async () => { await restoreEmpty(state.db,file); return '디자인 보관함에 복구했습니다.'; });
});
async function refresh() { if (canWrite()) { try { await load(); if (!state.busy) render(); } catch (e) { notice(explain(e),true); } } }
if (updates) updates.onmessage = refresh;
window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
async function init() {
  applyPlaylist(readCachedPlaylist()); sourceStatus(); render();
  refreshPlaylist();
  try { state.db = await openDesign(); await load(); }
  catch (e) { state.db?.close(); state.db = null; notice(`디자인 보관함 오류: ${explain(e)}`,true); }
  render();
}
init();
