import {openDesign, readPersonal, readDesign, normalizeVideos, searchVideos, keyFor, titleKey, prepareAsset, addAsset, linkAsset, unlinkAsset, deleteUnlinked, makeBackup, restoreEmpty} from './design-archive-store.js';

const $ = id => document.getElementById(id);
const names = {thumb: '로컬 썸네일', cover: '커버아트', common: '공통 재킷'};
const sections = ['videos','library','common'];
const state = {db: null, videos: [], source: 'none', assets: new Map(), links: new Map(), busy: false, tab: 'videos', pages: {videos: 0, library: 0, common: 0}, urls: [], upload: null, match: null};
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
const controls = ['persist','export','restore','import-thumb','import-cover','import-common'];
const canWrite = () => state.db && !state.busy;
const canLink = () => canWrite() && state.source === 'personal';
function notice(text, error = false) { $('status').classList.toggle('error', error); $('status').textContent = text; }
function explain(error) { return error?.name === 'QuotaExceededError' ? '이 브라우저의 저장 공간이 부족합니다. 기존 자료는 유지됩니다.' : error?.message || '작업을 마치지 못했습니다.'; }
async function load() {
  const {assets, links} = await readDesign(state.db);
  state.assets = new Map(assets.map(a => [a.id,a]));
  state.links = new Map(links.map(l => [l.key,l]));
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
  if (!asset && !remote) return node('div', cls, '미등록');
  const frame = button('', () => zoom(title, asset, remote), {className: cls, label: `${title} 확대`});
  const img = node('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
  let url = remote;
  if (asset) { url = URL.createObjectURL(asset.blob); state.urls.push(url); }
  img.addEventListener('error', () => { frame.replaceChildren(document.createTextNode('이미지 표시 불가')); frame.disabled = true; });
  img.src = url; frame.append(img); return frame;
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
  if (state.source !== 'personal') return box;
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
  card.append(node('h3',null,v.title), node('p','context',[v.number ? `#${v.number}` : '번호 미확인',dateLabel(v),`YouTube ID: ${v.id}`].filter(Boolean).join(' · ')));
  const pair = node('div','pair');
  for (const kind of ['thumb','cover']) {
    const key = keyFor(v.id,kind), asset = state.source === 'personal' ? state.assets.get(state.links.get(key)?.assetId) : undefined;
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
function suggestions(asset) {
  const stem = asset.name.replace(/\.[^.]+$/, '');
  const number = stem.match(/^\s*\[?(?:#|no\.?\s*)?(\d{1,4})(?:\s*번|\s*\]|[.\s_-]|$)/i)?.[1];
  const normalized = titleKey(stem.replace(/^\s*\[?(?:#|no\.?\s*)?\d{1,4}(?:\s*번|\s*\]|[.\s_-])+\s*/i,''));
  const matchesTitle = state.videos.filter(v => titleKey(v.title) === normalized);
  const matchesNumber = number ? state.videos.filter(v => v.number === Number(number)) : [];
  const choices = new Map();
  for (const v of matchesTitle) choices.set(v.id,{v,reason: matchesTitle.length === 1 ? '파일명 제목 일치' : '동일 제목 후보'});
  for (const v of matchesNumber) choices.set(v.id,{v,reason: choices.has(v.id) ? '파일명 제목·번호 후보' : '파일명 번호 후보'});
  return [...choices.values()];
}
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
    if (!canLink()) return;
    const expected = state.links.get(keyFor(v.id,a.kind))?.assetId ?? null;
    $('match').close();
    if (!(await ask(expected ? '기존 연결 교체' : '영상에 연결', `${a.name} → ${v.title} (${v.id})${expected ? '\n이전에 연결된 복사본은 미연결 이미지로 이동합니다.' : ''}`))) return;
    work('연결 중…', async () => { await linkAsset(state.db,v.id,a.kind,expected,{assetId:a.id}); return '확인한 영상에 복사본을 연결했습니다.'; });
  })));
}
$('match-search').addEventListener('input', showMatches);
function assetCard(asset) {
  const card = node('article','card'), actions = node('div','actions');
  card.append(node('h3',null,asset.name), node('p','context',names[asset.kind]));
  const image = media(asset.name,asset.kind,asset); image.classList.add('library-media'); card.append(image);
  if (asset.kind !== 'common') actions.append(button('영상에 연결', () => openMatch(asset), {disabled: !canLink()}));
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
function render() {
  for (const url of state.urls) URL.revokeObjectURL(url);
  state.urls = [];
  const tabs = ['tab-videos','tab-library','tab-common'];
  sections.forEach((id,i) => { $(id).hidden = id !== state.tab; $(tabs[i]).setAttribute('aria-pressed',String(id === state.tab)); });
  for (const id of controls) $(id).disabled = !canWrite();
  if (canWrite()) {
    $('persist').disabled = typeof navigator.storage?.persist !== 'function';
    $('export').disabled = !state.assets.size;
    $('restore').disabled = Boolean(state.assets.size || state.links.size);
  }
  if (state.tab === 'videos') {
    const filter = $('filter').value;
    const registered = (v,kind) => state.source === 'personal' && state.links.has(keyFor(v.id,kind));
    const rows = searchVideos(state.videos,$('search').value).filter(v => filter === 'all' || (filter === 'both' ? registered(v,'thumb') && registered(v,'cover') : !registered(v,filter)));
    pageCards('videos',rows,videoCard,'video-grid','video-count','video-pages',state.videos.length);
  } else {
    const tab = state.tab;
    const linked = new Set([...state.links.values()].map(l => l.assetId));
    const all = [...state.assets.values()].filter(a => tab === 'common' ? a.kind === 'common' : a.kind !== 'common' && !linked.has(a.id));
    all.sort((a,b) => b.added-a.added || a.name.localeCompare(b.name, 'ko'));
    const rows = tab === 'library' ? all.filter(a => titleKey(a.name).includes(titleKey($('file-search').value))) : all;
    pageCards(tab,rows,assetCard,`${tab}-grid`,`${tab}-count`,`${tab}-pages`,all.length);
  }
  for (const part of sections.filter(s => s !== state.tab)) $(`${part === 'videos' ? 'video' : part}-grid`).replaceChildren();
}
for (const [id,tab] of [['tab-videos','videos'],['tab-library','library'],['tab-common','common']]) $(id).addEventListener('click', () => {state.tab = tab; render();});
for (const [id,event,tab] of [['search','input','videos'],['filter','change','videos'],['file-search','input','library']]) $(id).addEventListener(event, () => {state.pages[tab] = 0; render();});
for (const kind of ['thumb','cover','common']) $(`import-${kind}`).addEventListener('click', () => choose(kind));
$('preview').addEventListener('click', async () => {
  if (state.source !== 'none') return;
  const btn = $('preview'); btn.disabled = true;
  try {
    const response = await fetch('./archive-catalog.json', {credentials: 'omit'});
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (data.schema !== 1 || !Array.isArray(data.videos)) throw new Error();
    const rows = normalizeVideos(data.videos);
    if (!rows.length) throw new Error();
    state.source = 'preview'; state.videos = rows; btn.hidden = true;
    $('source').textContent = `공개 배포본 ${rows.length}개 미리보기 · 개인 목록이 아닙니다. 영상 연결은 개인 원본 브라우저에서만 할 수 있습니다.`;
    render();
  } catch { notice('공개 미리보기 목록을 불러오지 못했습니다.',true); btn.disabled = false; }
});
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
  try {
    state.videos = await readPersonal();
    if (state.videos.length) {
      state.source = 'personal';
      $('source').textContent = `개인 영상 ${state.videos.length}개 · 읽기 전용으로 참조합니다. 번호는 설명에서 확인된 경우만 표시합니다.`;
    } else $('source').textContent = '현재 브라우저에서 개인 영상 목록을 찾지 못했습니다. 원본을 사용하던 브라우저 프로필에서 다시 열어 주세요.';
  } catch { $('source').textContent = '현재 브라우저에서 개인 영상 목록을 읽지 못했습니다. 이 작업은 원본을 생성하거나 복구하지 않습니다.'; }
  $('preview').hidden = state.source !== 'none';
  try { state.db = await openDesign(); await load(); }
  catch (e) { state.db?.close(); state.db = null; notice(`디자인 보관함 오류: ${explain(e)}`,true); }
  render();
}
init();
