// Read-only entry point. Common gallery layout, search and playlist cache are
// kept; private image storage and controls remain in the legacy/local modules.
import {fetchPlaylist, readCachedPlaylist, saveCachedPlaylist, playlistVideos, searchVideos} from './design-archive-playlist.js?v=design7';
import {fetchArchiveStats, formatCount} from './design-archive-stats.js?v=design1';
import {fetchCoverMap, mergeCovers} from './design-archive-gallery.js?v=design1';

const $ = id => document.getElementById(id);
const state = {videos: [], snapshot: null, playlistFailed: false, staleWarning: null, refreshing: false, refreshedAt: 0, page: 0, statsKey: null, covers: new Map()};
const dateLabel = v => /^\d{4}-\d\d-\d\d/.test(v.date) ? v.date.slice(0,10) : '';
function node(tag, className, content) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (content !== undefined) el.textContent = content;
  return el;
}
function button(label, action, options = {}) {
  const el = node('button', options.className, label);
  el.type = 'button'; el.disabled = Boolean(options.disabled);
  if (options.label) el.setAttribute('aria-label', options.label);
  el.addEventListener('click', action);
  return el;
}
$('zoom-close').addEventListener('click', () => $('zoom').close());
$('zoom').addEventListener('close', () => {const img = $('zoom-image'); img.onload = img.onerror = null; img.removeAttribute('src'); delete $('zoom').dataset.kind;});
const YT_HQ = /^https:\/\/i\.ytimg\.com\/vi\/[A-Za-z0-9_-]{11}\/hqdefault\.jpg$/;
function zoom(title, url, thumb) {
  const img = $('zoom-image'), box = $('zoom');
  $('zoom-label').textContent = title;
  img.alt = title; img.onload = img.onerror = null;
  if (thumb) box.dataset.kind = 'thumb'; else delete box.dataset.kind;
  if (thumb && YT_HQ.test(url)) {
    // Prefer the 16:9 maxres image; fall back once to hqdefault if it is missing or only a tiny placeholder.
    const back = () => {img.onload = img.onerror = null; img.src = url;};
    img.onerror = back; img.onload = () => {if (img.naturalWidth < 640) back();};
    img.src = url.replace('/hqdefault.jpg', '/maxresdefault.jpg');
  } else img.src = url;
  box.showModal();
}
function media(title, kind, url) {
  const cls = `media ${kind === 'thumb' ? 'wide' : 'cover'}`;
  if (!url) {
    if (kind !== 'cover') return node('div', cls+' empty', '공개 썸네일 없음');
    const holder = node('div', cls+' empty cover-placeholder');
    holder.append(node('span','ph-label','COVER ART'), node('span','ph-note','준비 중'));
    return holder;
  }
  const frame = button('', () => zoom(title,url,kind === 'thumb'), {className: cls, label: `${title} 확대`});
  const img = node('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
  img.addEventListener('error', () => {frame.replaceChildren(document.createTextNode('이미지 표시 불가')); frame.disabled = true;});
  const icon = node('span','media-zoom','⌕'); icon.setAttribute('aria-hidden','true');
  img.src = url; frame.append(img,icon); return frame;
}
function videoCard(v) {
  const card = node('article','card');
  const head = node('div','card-top'), chips = node('div','card-chips'), titles = node('div','card-titles');
  chips.append(node('span',v.cover?'chip ready':'chip missing',v.cover?'공개 커버아트':'공개 커버아트 없음'));
  titles.append(node('span','card-no',v.number ? `#${v.number}` : '번호 미확인'), node('h3',null,v.title));
  head.append(titles,chips);
  const meta = node('p','context card-meta');
  const date=dateLabel(v);
  if(date){const time=node('time',null,date);time.dateTime=date;meta.append(time);}
  const watch = node('a','watch-link','YouTube');
  watch.href = `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`;
  watch.target = '_blank'; watch.rel = 'noopener noreferrer';
  watch.setAttribute('aria-label', `${v.title} YouTube에서 보기`);
  meta.append(watch); card.append(head,meta);
  const pair = node('div','pair');
  for (const [kind,heading] of [['thumb','YouTube 썸네일'],['cover','커버아트']]) {
    const slot = node('div','slot');
    slot.append(node('h4',null,heading),media(`${v.title} ${heading}`,kind,v[kind]));
    pair.append(slot);
  }
  card.append(pair); return card;
}
function pageCards(rows) {
  const size = 12, total = state.videos.length, pages = Math.max(1,Math.ceil(rows.length/size));
  const page = state.page = Math.min(state.page,pages-1);
  $('video-grid').replaceChildren(...rows.slice(page*size,(page+1)*size).map(videoCard));
  $('video-count').textContent = rows.length ? `전체 ${total}개 중 ${rows.length}개 · ${page*size+1}–${Math.min((page+1)*size,rows.length)} 표시` : total ? `검색 또는 필터에 맞는 항목이 없습니다. (전체 ${total}개)` : '표시할 항목이 없습니다.';
  const pager = $('video-pages'); pager.replaceChildren();
  if (pages > 1) {
    const change = delta => {
      state.page += delta; render();
      (pager.querySelector(delta > 0 ? 'button:last-child:not(:disabled)' : 'button:first-child:not(:disabled)') || pager.querySelector('button:not(:disabled)'))?.focus();
    };
    pager.append(button('이전 페이지', () => change(-1), {disabled: page === 0}), node('span',null,`${page+1} / ${pages}`), button('다음 페이지', () => change(1), {disabled: page+1 === pages}));
  }
}
function render() {
  const filter = $('filter').value;
  if (state.snapshot) {
    const rows = searchVideos(state.videos,$('search').value).filter(v => filter === 'all' || (filter === 'both' ? v.thumb && v.cover : !v[filter]));
    pageCards(rows);
  } else {
    $('video-grid').replaceChildren(); $('video-pages').replaceChildren();
    $('video-count').textContent = state.playlistFailed ? '영상을 불러오지 못했습니다. 목록을 다시 불러와 주세요.' : '영상을 불러오는 중입니다.';
  }
}
for (const [id,event] of [['search','input'],['filter','change']]) $(id).addEventListener(event, () => {state.page = 0; render();});
const statTime = new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit'});
function renderStats() {
  $('stat-total').textContent = state.snapshot ? formatCount(state.videos.length) : '–';
  const stamp = state.snapshot && Date.parse(state.snapshot.updatedAt);
  $('stat-updated').textContent = Number.isFinite(stamp) ? statTime.format(stamp) : '–';
}
async function refreshStats() {
  // One stats fetch per playlist snapshot; failures keep the '–' placeholder.
  const key = state.snapshot ? `${state.snapshot.updatedAt}:${state.videos.length}` : null;
  if (!key || state.statsKey === key) return;
  state.statsKey = key;
  const stats = await fetchArchiveStats(state.videos.map(v => v.id));
  if (state.statsKey !== key) return;
  $('stat-views').textContent = formatCount(stats.views);
  $('stat-comments').textContent = formatCount(stats.comments);
  $('stat-subscribers').textContent = formatCount(stats.subscribers);
  if (stats.views === null && stats.subscribers === null) state.statsKey = null; // allow retry on next refresh
}
async function refreshGallery() {
  // Fetched alongside playlist refreshes, never per render. Failure keeps
  // the previous covers (or placeholders when none loaded yet).
  const covers = await fetchCoverMap();
  if (!covers.size && state.covers.size) return;
  const changed = covers.size !== state.covers.size || [...covers].some(([id, url]) => state.covers.get(id) !== url);
  if (!changed) return;
  state.covers = covers;
  if (state.snapshot) {
    state.videos = mergeCovers(state.videos, covers);
    $('video-grid').lorianoVideos = state.videos;
    if (!$('zoom').open) render();
  }
}
function applyPlaylist(next) {
  if (!next || (state.snapshot && Date.parse(next.updatedAt) <= Date.parse(state.snapshot.updatedAt))) return false;
  state.snapshot = next; state.videos = mergeCovers(playlistVideos(next), state.covers);
  $('video-grid').lorianoVideos = state.videos;
  $('video-grid').lorianoSnapshotAt = next.updatedAt;
  document.dispatchEvent(new Event('loriano-videos-refreshed'));
  renderStats(); refreshStats();
  return true;
}
function logStalePlaylist() {
  const stamp = state.snapshot?.updatedAt;
  if (stamp && Date.now() - Date.parse(stamp) > 26 * 60 * 60 * 1000 && state.staleWarning !== stamp) {
    state.staleWarning = stamp;
    console.warn('[Design Archive] Playlist snapshot is stale:', stamp);
  }
}
async function refreshPlaylist() {
  if (state.refreshing || $('zoom').open) return;
  state.refreshing = true; state.refreshedAt = Date.now(); $('refresh-playlist').disabled = true;
  const galleryJob = refreshGallery();
  try {
    const incoming = await fetchPlaylist();
    let accepted = incoming;
    try { accepted = saveCachedPlaylist(incoming); }
    catch (error) { console.warn('[Design Archive] Playlist cache write failed:', error); }
    state.playlistFailed = false;
    if (applyPlaylist(accepted)) render();
  } catch (error) {
    console.warn('[Design Archive] Playlist refresh failed:', error);
    const changed = applyPlaylist(readCachedPlaylist());
    state.playlistFailed = !state.snapshot;
    if (changed || !state.snapshot) render();
  } finally { await galleryJob; refreshStats(); state.refreshing = false; $('refresh-playlist').disabled = false; logStalePlaylist(); }
}
$('refresh-playlist').addEventListener('click', refreshPlaylist);
const revisit = () => { if (!document.hidden && Date.now() - state.refreshedAt > 60_000) refreshPlaylist(); };
document.addEventListener('visibilitychange', revisit);
window.addEventListener('online', refreshPlaylist);
window.addEventListener('pageshow', revisit);
setInterval(() => { if (!document.hidden) refreshPlaylist(); }, 5 * 60_000);
applyPlaylist(readCachedPlaylist()); render(); refreshPlaylist();
