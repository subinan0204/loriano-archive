export const PERSONAL = 'loriano-archive-v1';
export const DESIGN = 'loriano-design-archive-v1';
export const KINDS = ['thumb', 'cover', 'common'];
const MAX_IMAGE = 25 * 1024 ** 2;
const MAX_BACKUP = 512 * 1024 ** 2;
const MAX_HEADER = 2 * 1024 ** 2;
const MAGIC = 'LORIANO1';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const isVideoId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
export const keyFor = (videoId, kind) => `${videoId}:${kind}`;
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
  return [...unique.values()].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}
export function searchVideos(rows, query) {
  const key = titleKey(query);
  if (!key) return rows;
  const n = key.match(/^(?:#|no\.?\s*)?(\d{1,4})(?:번)?$/i)?.[1];
  if (n) return rows.filter(v => v.number === Number(n) || (!key.startsWith('#') && key === n && titleKey(v.title).includes(key)));
  return rows.filter(v => titleKey(v.title).includes(key) || v.id.toLowerCase() === key);
}
export async function readPersonal() {
  if (!globalThis.indexedDB) throw new Error('브라우저 저장소에 접근할 수 없습니다.');
  if (typeof indexedDB.databases === 'function' && !(await indexedDB.databases()).some(db => db.name === PERSONAL)) return [];
  const db = await new Promise((resolve, reject) => {
    let done = false;
    const finish = (value, error) => { if (done) { value?.close(); return; } done = true; clearTimeout(timer); error ? reject(error) : resolve(value); };
    const timer = setTimeout(() => finish(null, new Error('개인 목록을 제때 읽지 못했습니다.')), 4000);
    const req = indexedDB.open(PERSONAL);
    req.onupgradeneeded = () => { req.transaction.abort(); finish(null); };
    req.onsuccess = () => finish(req.result);
    req.onerror = () => finish(null, req.error);
    req.onblocked = () => finish(null, new Error('다른 탭에서 개인 저장소를 사용 중입니다.'));
  });
  if (!db) return [];
  try {
    if (!db.objectStoreNames.contains('videos')) throw new Error('개인 영상 저장소 구조가 예상과 다릅니다.');
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('videos', 'readonly');
      const request = tx.objectStore('videos').getAll();
      tx.oncomplete = () => resolve(normalizeVideos(request.result));
      tx.onabort = () => reject(tx.error || new Error('개인 목록 읽기가 중단됐습니다.'));
    });
  } finally { db.close(); }
}
export function openDesign() {
  return new Promise((resolve, reject) => {
    let done = false;
    const req = indexedDB.open(DESIGN, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('assets', {keyPath: 'id'});
      req.result.createObjectStore('links', {keyPath: 'key'}).createIndex('assetId', 'assetId', {unique: true});
    };
    req.onsuccess = () => {
      const db = req.result;
      if (done) { db.close(); return; }
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => { done = true; reject(new Error('다른 탭에서 디자인 보관함을 사용 중입니다.')); };
  });
}
function transaction(db, mode, work) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['assets', 'links'], mode);
    let error, output;
    function stop(reason) { error = reason; tx.abort(); }
    tx.oncomplete = () => resolve(typeof output === 'function' ? output() : output);
    tx.onabort = () => reject(error || tx.error || new Error('디자인 보관함 작업이 중단됐습니다.'));
    try { output = work(tx.objectStore('assets'), tx.objectStore('links'), stop); }
    catch (e) { stop(e); }
  });
}
export function readDesign(db) {
  return transaction(db, 'readonly', (assets, links) => {
    const a = assets.getAll(), l = links.getAll();
    return () => ({assets: a.result, links: l.result});
  });
}
async function imageBlob(file) {
  if (file.size < 12 || file.size > MAX_IMAGE) throw new Error('파일당 25 MiB 이하의 이미지만 등록할 수 있습니다.');
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const prefix = String.fromCharCode(...bytes);
  const png = [137,80,78,71,13,10,26,10].every((v,i) => bytes[i] === v);
  const type = png ? 'image/png' : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'image/jpeg' : prefix.startsWith('RIFF') && prefix.endsWith('WEBP') ? 'image/webp' : null;
  if (!type) throw new Error('JPEG, PNG, WebP만 등록할 수 있습니다.');
  const blob = file.slice(0, file.size, type);
  let decoded;
  try { decoded = await createImageBitmap(blob); }
  catch { throw new Error('읽을 수 없는 이미지입니다.'); }
  try {
    if (decoded.width * decoded.height > 40_000_000) throw new Error('4,000만 픽셀 이하의 이미지만 등록할 수 있습니다.');
  } finally { decoded.close(); }
  return blob;
}
export async function prepareAsset(file, kind) {
  if (!KINDS.includes(kind)) throw new Error('알 수 없는 이미지 유형입니다.');
  const blob = await imageBlob(file);
  return {id: crypto.randomUUID(), kind, name: (file.name || '이미지').slice(0, 255), blob, added: Date.now()};
}
export function addAsset(db, asset) { return transaction(db, 'readwrite', assets => { assets.add(asset); }); }
function changed() { return new Error('다른 화면에서 관계가 바뀌었습니다. 목록을 확인하고 다시 시도해 주세요.'); }
export function linkAsset(db, videoId, kind, expected, {asset, assetId}) {
  if (!isVideoId(videoId) || !['thumb', 'cover'].includes(kind)) throw new Error('잘못된 영상 또는 이미지 유형입니다.');
  const key = keyFor(videoId, kind);
  return transaction(db, 'readwrite', (assets, links, stop) => {
    links.get(key).onsuccess = ({target}) => {
      if ((target.result?.assetId ?? null) !== expected) return stop(changed());
      if (asset) {
        if (asset.kind !== kind) return stop(changed());
        assets.add(asset);
        links.put({key, videoId, kind, assetId: asset.id});
      } else assets.get(assetId).onsuccess = event => {
        if (event.target.result?.kind !== kind) return stop(changed());
        links.index('assetId').getKey(assetId).onsuccess = event => {
          if (event.target.result !== undefined) return stop(changed());
          links.put({key, videoId, kind, assetId});
        };
      };
    };
  });
}
export function unlinkAsset(db, key, expected, remove = false) {
  return transaction(db, 'readwrite', (assets, links, stop) => {
    links.get(key).onsuccess = ({target}) => {
      if (target.result?.assetId !== expected) return stop(changed());
      links.delete(key);
      if (remove) assets.delete(expected);
    };
  });
}
export function deleteUnlinked(db, assetId) {
  return transaction(db, 'readwrite', (assets, links, stop) => {
    links.index('assetId').getKey(assetId).onsuccess = ({target}) => {
      if (target.result !== undefined) return stop(changed());
      assets.delete(assetId);
    };
  });
}
export async function makeBackup(db) {
  const {assets, links} = await readDesign(db);
  const header = encoder.encode(JSON.stringify({assets: assets.map(({blob, ...a}) => ({...a, size: blob.size})), links}));
  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, header.byteLength);
  const file = new Blob([MAGIC, length.buffer, header, ...assets.map(a => a.blob)], {type: 'application/octet-stream'});
  if (header.byteLength > MAX_HEADER || file.size > MAX_BACKUP) throw new Error('백업 최대 크기(512 MiB)를 초과했습니다.');
  return file;
}
export async function restoreEmpty(db, file) {
  const invalid = () => new Error('백업이 손상됐거나 지원하는 디자인 백업 형식이 아닙니다.');
  if (file.size < 13 || file.size > MAX_BACKUP) throw invalid();
  if (await file.slice(0,8).text() !== MAGIC) throw invalid();
  const length = new DataView(await file.slice(8,12).arrayBuffer()).getUint32(0);
  let offset = 12 + length;
  if (!length || length > MAX_HEADER || offset > file.size) throw invalid();
  let meta;
  try { meta = JSON.parse(decoder.decode(await file.slice(12,offset).arrayBuffer())); } catch { throw invalid(); }
  if (!Array.isArray(meta?.assets) || !Array.isArray(meta?.links)) throw invalid();
  const assets = new Map(), links = new Map(), linked = new Set();
  for (const a of meta.assets) {
    if (!a || typeof a.id !== 'string' || !uuidPattern.test(a.id) || assets.has(a.id) || !KINDS.includes(a.kind) || typeof a.name !== 'string' || !a.name || a.name.length > 255 || !Number.isSafeInteger(a.added) || a.added < 0 || !Number.isSafeInteger(a.size) || a.size < 12 || a.size > MAX_IMAGE || offset + a.size > file.size) throw invalid();
    const blob = await imageBlob(file.slice(offset, offset + a.size));
    offset += a.size;
    assets.set(a.id, {id: a.id, kind: a.kind, name: a.name, added: a.added, blob});
  }
  if (offset !== file.size) throw invalid();
  for (const l of meta.links) {
    if (!l || !isVideoId(l.videoId) || !['thumb','cover'].includes(l.kind) || l.key !== keyFor(l.videoId, l.kind) || links.has(l.key) || linked.has(l.assetId) || assets.get(l.assetId)?.kind !== l.kind) throw invalid();
    links.set(l.key, {key: l.key, videoId: l.videoId, kind: l.kind, assetId: l.assetId});
    linked.add(l.assetId);
  }
  await transaction(db, 'readwrite', (a, l, stop) => {
    const countA = a.count(), countL = l.count();
    countL.onsuccess = () => {
      if (countA.result || countL.result) return stop(new Error('이미 데이터가 있는 보관함에는 덮어쓸 수 없습니다.'));
      for (const item of assets.values()) a.add(item);
      for (const item of links.values()) l.add(item);
    };
  });
}
