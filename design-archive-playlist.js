// Existing public metadata normalization and search, without a private storage dependency.
export const isVideoId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
export const titleKey = value => value.normalize('NFKC').toLocaleLowerCase('ko').replace(/\s+/g, ' ').trim();
const verifiedNumber = v => {
  const n = (typeof v.description === 'string' ? v.description : '').match(/^\s*Subin['’]s CCM Piano Cover\s*#?\s*(\d{1,4})(?:\s|$)/i)?.[1];
  return n && Number(n) > 0 ? Number(n) : null;
};
export function normalizeVideos(rows) {
  const unique = new Map();
  for (const v of rows) if (v && isVideoId(v.id) && !v.sample && typeof v.title === 'string' && v.title.trim()) {
    if (!unique.has(v.id)) unique.set(v.id, {id: v.id, title: v.title, number: verifiedNumber(v), date: typeof v.publishedAt === 'string' ? v.publishedAt : '', thumb: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`});
  }
  return [...unique.values()];
}
export function searchVideos(rows, query) {
  const key = titleKey(query);
  if (!key) return rows;
  const n = key.match(/^(?:#|no\.?\s*)?(\d{1,4})(?:번)?$/i)?.[1];
  if (n) return rows.filter(v => v.number === Number(n) || (!key.startsWith('#') && key === n && titleKey(v.title).includes(key)));
  return rows.filter(v => titleKey(v.title).includes(key) || v.id.toLowerCase() === key);
}

export const PLAYLIST_ID = 'PLw0Eei7VXrvLJuQGHTo56dq0bGX9cKhy-';
export const ENDPOINT = 'https://loriano-playlist-sync.subinan0204.workers.dev/api/playlist';
const CACHE_KEY = `loriano-design-playlist-v1:${PLAYLIST_ID}`;
const MAX_TRACKS = 5000; // Mirrors the existing Worker's pagination safety limit, not an expected count.
const isoDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
export function validatePlaylist(value) {
  if (value?.schema !== 1 || value.playlistId !== PLAYLIST_ID || !isoDate(value.updatedAt) ||
      !Array.isArray(value.tracks) || !Number.isSafeInteger(value.count) || value.count !== value.tracks.length || value.count <= 0 || value.count > MAX_TRACKS) throw new Error('지정 재생목록 응답이 유효하지 않습니다.');
  const ids = new Set();
  const tracks = value.tracks.map(v => {
    if (!v || !isVideoId(v.id) || ids.has(v.id) || typeof v.title !== 'string' || !v.title.trim() || v.title.length > 500 ||
        !isoDate(v.publishedAt) || typeof v.description !== 'string' || v.sample || ['Private video','Deleted video'].includes(v.title)) throw new Error('재생목록에 누락되거나 중복된 영상이 있습니다.');
    ids.add(v.id);
    return {id: v.id, title: v.title, publishedAt: v.publishedAt, description: v.description.split(/\r?\n/,1)[0].slice(0,500)};
  });
  return {schema: 1, playlistId: PLAYLIST_ID, updatedAt: value.updatedAt, count: tracks.length, tracks};
}
export function readCachedPlaylist(storage) {
  try { return validatePlaylist(JSON.parse((storage ?? window.localStorage).getItem(CACHE_KEY))); }
  catch { return null; }
}
export function saveCachedPlaylist(candidate, storage) {
  const snapshot = validatePlaylist(candidate);
  storage ??= window.localStorage;
  const old = readCachedPlaylist(storage);
  if (old && Date.parse(old.updatedAt) >= Date.parse(snapshot.updatedAt)) return old;
  storage.setItem(CACHE_KEY,JSON.stringify(snapshot));
  return snapshot;
}
export async function fetchPlaylist(request = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await request(ENDPOINT,{method:'GET',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal});
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('지정 재생목록을 불러오지 못했습니다.');
    return validatePlaylist(await response.json());
  } finally { clearTimeout(timer); }
}
// No order inference: the Worker already validated the canonical YouTube playlist order.
export const playlistVideos = snapshot => normalizeVideos(snapshot.tracks);
