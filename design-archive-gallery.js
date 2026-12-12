// Public cover-art gallery from the cover Worker. Read-only, no credentials;
// any failure returns an empty map so the page keeps its placeholders.
// Note: the cover service currently lives on the loriano-cover-staging
// Worker (48 live covers at last check); renaming/migrating it later only
// requires changing COVER_ORIGIN here and the CSP entries in the HTML.
export const COVER_ORIGIN = 'https://loriano-cover-staging.subinan0204.workers.dev';
export const GALLERY_URL = `${COVER_ORIGIN}/public/gallery.json`;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const VERSION = /^[A-Za-z0-9_-]{1,128}$/;

// Validate one gallery item and return [videoId, coverUrl] or null. The URL
// must be exactly this origin's image path for the same video, carrying the
// item's version as its only query parameter.
export function coverEntry(item) {
  if (!item || typeof item !== 'object' || item.kind !== 'cover') return null;
  const {videoId, version, url} = item;
  if (typeof videoId !== 'string' || !VIDEO_ID.test(videoId)) return null;
  if (typeof version !== 'string' || !VERSION.test(version)) return null;
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.origin !== COVER_ORIGIN) return null;
  if (parsed.pathname !== `/public/image/${videoId}/cover`) return null;
  if (parsed.username || parsed.password || parsed.hash) return null;
  const params = [...parsed.searchParams.entries()];
  if (params.length !== 1 || params[0][0] !== 'v' || params[0][1] !== version) return null;
  return [videoId, parsed.href];
}

// Map videoId -> cover URL from a gallery.json payload. Duplicates and
// malformed items are ignored; a malformed payload yields an empty map.
export function coverMapFromGallery(payload) {
  const map = new Map();
  if (!payload || !Array.isArray(payload.items)) return map;
  for (const item of payload.items) {
    const entry = coverEntry(item);
    if (entry && !map.has(entry[0])) map.set(entry[0], entry[1]);
  }
  return map;
}

// Return new video rows with `cover` set from the map (absent when unknown),
// leaving the input rows untouched so chip/filter logic sees plain fields.
export function mergeCovers(videos, coverMap) {
  return videos.map(v => {
    const cover = coverMap.get(v.id);
    if (!cover) {
      if (!('cover' in v)) return v;
      const {cover: _dropped, ...rest} = v;
      return rest;
    }
    return v.cover === cover ? v : {...v, cover};
  });
}

export async function fetchCoverMap(request = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await request(GALLERY_URL, {method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal});
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('커버 갤러리 응답이 유효하지 않습니다.');
    return coverMapFromGallery(await response.json());
  } catch {
    return new Map();
  } finally { clearTimeout(timer); }
}
