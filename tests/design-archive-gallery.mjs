import assert from 'node:assert/strict';
import {coverEntry, coverMapFromGallery, fetchCoverMap, mergeCovers, COVER_ORIGIN, GALLERY_URL} from '../design-archive-gallery.js';

const item = (videoId, version = 'v123_-ABC') => ({
  videoId, kind: 'cover', version,
  url: `${COVER_ORIGIN}/public/image/${videoId}/cover?v=${version}`
});

assert.deepEqual(coverEntry(item('aaaaaaaaaaa')), ['aaaaaaaaaaa', `${COVER_ORIGIN}/public/image/aaaaaaaaaaa/cover?v=v123_-ABC`]);
// Wrong kind, id, origin, path, version mismatch, extra params, credentials.
assert.equal(coverEntry({...item('aaaaaaaaaaa'), kind: 'thumb'}), null);
assert.equal(coverEntry(item('short')), null);
assert.equal(coverEntry({...item('aaaaaaaaaaa'), url: 'https://evil.example/public/image/aaaaaaaaaaa/cover?v=v123_-ABC'}), null);
assert.equal(coverEntry({...item('aaaaaaaaaaa'), url: `${COVER_ORIGIN}/public/image/bbbbbbbbbbb/cover?v=v123_-ABC`}), null);
assert.equal(coverEntry({...item('aaaaaaaaaaa'), url: `${COVER_ORIGIN}/public/image/aaaaaaaaaaa/cover?v=other`}), null);
assert.equal(coverEntry({...item('aaaaaaaaaaa'), url: `${COVER_ORIGIN}/public/image/aaaaaaaaaaa/cover?v=v123_-ABC&x=1`}), null);
assert.equal(coverEntry({...item('aaaaaaaaaaa'), version: 'bad version!'}), null);
assert.equal(coverEntry(null), null);

const map = coverMapFromGallery({items: [
  item('aaaaaaaaaaa'), item('aaaaaaaaaaa', 'second'), item('bbbbbbbbbbb'),
  {...item('ccccccccccc'), kind: 'thumb'}, 'junk'
]});
assert.equal(map.size, 2);
assert.ok(map.get('aaaaaaaaaaa').endsWith('v=v123_-ABC')); // first wins
assert.equal(coverMapFromGallery(null).size, 0);
assert.equal(coverMapFromGallery({items: 'nope'}).size, 0);

// Merge sets cover only where known, drops stale cover, does not mutate input.
const videos = [{id: 'aaaaaaaaaaa', title: 'A'}, {id: 'bbbbbbbbbbb', title: 'B', cover: 'stale'}, {id: 'ccccccccccc', title: 'C'}];
const merged = mergeCovers(videos, new Map([['aaaaaaaaaaa', 'https://x/cover']]));
assert.equal(merged[0].cover, 'https://x/cover');
assert.equal('cover' in merged[1], false);
assert.equal(merged[2], videos[2]);
assert.equal(videos[0].cover, undefined);
assert.equal(videos[1].cover, 'stale');

// Fetch hits exactly the gallery URL without credentials; failure is empty.
const calls = [];
const fetched = await fetchCoverMap(async (url, options) => {
  calls.push([url, options]);
  return {ok: true, headers: {get: () => 'application/json'}, json: async () => ({items: [item('aaaaaaaaaaa')]})};
});
assert.equal(fetched.size, 1);
assert.equal(calls[0][0], GALLERY_URL);
assert.equal(calls[0][1].credentials, 'omit');
assert.equal(calls[0][1].cache, 'no-store');
assert.equal((await fetchCoverMap(async () => { throw new Error('offline'); })).size, 0);
assert.equal((await fetchCoverMap(async () => ({ok: false, headers: {get: () => 'application/json'}, json: async () => ({})}))).size, 0);

console.log('design-archive-gallery: all assertions passed');
