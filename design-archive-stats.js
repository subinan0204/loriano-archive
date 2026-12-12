// Public archive statistics via the production playlist-sync Worker's
// read-only YouTube proxy. No API key or private data is involved; any
// failure leaves the affected figure as null so the page can show '–'.
export const STATS_PROXY_ORIGIN = 'https://loriano-playlist-sync.subinan0204.workers.dev';
export const ARCHIVE_CHANNEL_ID = 'UCusi43_1xufJnixaugM4_Ng';
const BATCH_SIZE = 50; // YouTube videos.list id limit, mirrored by the proxy.

export const parseCount = value => {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
};
export const formatCount = value => value === null || value === undefined ? '–' : value.toLocaleString('ko-KR');

// Sum view/comment counts for the requested playlist videos only. Items
// outside the requested set, duplicates, and malformed counts are ignored;
// returns null when no requested video reported a usable view count.
export function aggregateVideoStats(items, requestedIds) {
  if (!Array.isArray(items)) return null;
  const wanted = new Set(requestedIds);
  const seen = new Set();
  let views = 0, comments = 0, counted = 0;
  for (const item of items) {
    if (!item || !wanted.has(item.id) || seen.has(item.id)) continue;
    const viewCount = parseCount(item.statistics?.viewCount);
    if (viewCount === null) continue;
    seen.add(item.id);
    views += viewCount;
    comments += parseCount(item.statistics?.commentCount) ?? 0;
    counted++;
  }
  return counted ? {views, comments, countedVideos: counted} : null;
}
export function subscriberCountFromChannel(items) {
  if (!Array.isArray(items)) return null;
  const channel = items.find(item => item?.id === ARCHIVE_CHANNEL_ID);
  if (!channel || channel.statistics?.hiddenSubscriberCount === true) return null;
  return parseCount(channel.statistics?.subscriberCount);
}
async function fetchJson(url, request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await request(url, {method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal});
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('통계 응답이 유효하지 않습니다.');
    return await response.json();
  } finally { clearTimeout(timer); }
}
// Views/comments cover the design-archive playlist; subscribers are the
// channel total. Each part fails independently to null.
export async function fetchArchiveStats(videoIds, request = fetch) {
  const ids = [...new Set(videoIds)];
  const videosJob = (async () => {
    const items = [];
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const batch = ids.slice(i, i + BATCH_SIZE);
      const url = `${STATS_PROXY_ORIGIN}/api/youtube/videos?part=statistics&id=${batch.map(encodeURIComponent).join(',')}`;
      const data = await fetchJson(url, request);
      if (!Array.isArray(data?.items)) throw new Error('통계 응답이 유효하지 않습니다.');
      items.push(...data.items);
    }
    return aggregateVideoStats(items, ids);
  })().catch(() => null);
  const subscribersJob = fetchJson(
    `${STATS_PROXY_ORIGIN}/api/youtube/channels?part=statistics&id=${ARCHIVE_CHANNEL_ID}`, request
  ).then(data => subscriberCountFromChannel(data?.items)).catch(() => null);
  const [videoStats, subscribers] = await Promise.all([videosJob, subscribersJob]);
  return {
    views: videoStats?.views ?? null,
    comments: videoStats?.comments ?? null,
    countedVideos: videoStats?.countedVideos ?? 0,
    trackCount: ids.length,
    subscribers
  };
}
