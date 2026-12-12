import assert from 'node:assert/strict';
import {aggregateVideoStats, fetchArchiveStats, formatCount, parseCount, subscriberCountFromChannel, ARCHIVE_CHANNEL_ID} from '../design-archive-stats.js';

assert.equal(parseCount('9893'), 9893);
assert.equal(parseCount(0), 0);
assert.equal(parseCount('-1'), null);
assert.equal(parseCount('1.5'), null);
assert.equal(parseCount(undefined), null);
assert.equal(formatCount(9893), '9,893');
assert.equal(formatCount(null), '–');

// Only requested, de-duplicated videos with usable view counts are summed.
assert.deepEqual(aggregateVideoStats([
  {id: 'aaaaaaaaaaa', statistics: {viewCount: '100', commentCount: '3'}},
  {id: 'bbbbbbbbbbb', statistics: {viewCount: '50'}}, // missing comments count as 0
  {id: 'aaaaaaaaaaa', statistics: {viewCount: '999', commentCount: '9'}}, // duplicate ignored
  {id: 'ccccccccccc', statistics: {viewCount: '999', commentCount: '9'}}, // not requested
  {id: 'ddddddddddd', statistics: {viewCount: 'bad', commentCount: '1'}} // unusable
], ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ddddddddddd']), {views: 150, comments: 3, countedVideos: 2});
assert.equal(aggregateVideoStats([], ['aaaaaaaaaaa']), null);
assert.equal(aggregateVideoStats(null, ['aaaaaaaaaaa']), null);

assert.equal(subscriberCountFromChannel([{id: ARCHIVE_CHANNEL_ID, statistics: {subscriberCount: '362', hiddenSubscriberCount: false}}]), 362);
assert.equal(subscriberCountFromChannel([{id: ARCHIVE_CHANNEL_ID, statistics: {subscriberCount: '362', hiddenSubscriberCount: true}}]), null);
assert.equal(subscriberCountFromChannel([{id: 'UCotherchanne', statistics: {subscriberCount: '1'}}]), null);

// Batches of 50, proxy endpoints only, partial failure stays graceful.
const ids = Array.from({length: 120}, (_, i) => String(i).padStart(11, '0'));
const calls = [];
const okResponse = body => ({ok: true, headers: {get: () => 'application/json'}, json: async () => body});
const stats = await fetchArchiveStats(ids, async url => {
  calls.push(url);
  if (url.includes('/api/youtube/channels')) return okResponse({items: [{id: ARCHIVE_CHANNEL_ID, statistics: {subscriberCount: '362'}}]});
  const batch = new URL(url).searchParams.get('id').split(',');
  assert.ok(batch.length <= 50);
  return okResponse({items: batch.map(id => ({id, statistics: {viewCount: '10', commentCount: '1'}}))});
});
assert.deepEqual(stats, {views: 1200, comments: 120, countedVideos: 120, trackCount: 120, subscribers: 362});
assert.equal(calls.filter(u => u.includes('/api/youtube/videos')).length, 3);
assert.ok(calls.every(u => u.startsWith('https://loriano-playlist-sync.subinan0204.workers.dev/api/youtube/')));

const failed = await fetchArchiveStats(ids.slice(0, 2), async () => { throw new Error('offline'); });
assert.deepEqual(failed, {views: null, comments: null, countedVideos: 0, trackCount: 2, subscribers: null});

console.log('design-archive-stats: all assertions passed');
