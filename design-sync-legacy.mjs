const MAGIC = 'LORIANO1';
const MAX_IMAGE = 25 * 1024 ** 2;
const MAX_BACKUP = 512 * 1024 ** 2;
const MAX_HEADER = 2 * 1024 ** 2;
const KINDS = new Set(['thumb', 'cover']);
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const PNG = [137, 80, 78, 71, 13, 10, 26, 10];

const invalid = () => new Error('Backup is invalid or unsupported.');
const hasExactKeys = (value, expected) => value !== null
  && typeof value === 'object'
  && !Array.isArray(value)
  && Object.keys(value).length === expected.length
  && expected.every(key => Object.hasOwn(value, key));
const keyFor = (videoId, kind) => `${videoId}:${kind}`;

/**
 * Inspect a LORIANO1 design backup without changing any state.
 * Only metadata for eligible thumb/cover assets and their links is returned.
 */
export async function inspectLegacyBackup(input, { videoIds } = {}) {
  let bytes;
  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    if (input.size < 13 || input.size > MAX_BACKUP) throw invalid();
    bytes = new Uint8Array(await input.arrayBuffer());
  } else if (input instanceof Uint8Array) {
    if (input.byteLength < 13 || input.byteLength > MAX_BACKUP) throw invalid();
    // Preserve only the supplied view, not unrelated bytes in its backing buffer.
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  } else {
    throw new TypeError('Expected a Blob or Uint8Array.');
  }

  if (bytes.byteLength < 13 || bytes.byteLength > MAX_BACKUP) throw invalid();
  for (let i = 0; i < MAGIC.length; i++) {
    if (bytes[i] !== MAGIC.charCodeAt(i)) throw invalid();
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(8, false);
  if (headerLength === 0 || headerLength > MAX_HEADER || 12 + headerLength > bytes.byteLength) throw invalid();

  let header;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    header = JSON.parse(decoder.decode(bytes.subarray(12, 12 + headerLength)));
  } catch {
    throw invalid();
  }
  if (!hasExactKeys(header, ['assets', 'links']) || !Array.isArray(header.assets) || !Array.isArray(header.links)) throw invalid();

  const ids = new Set();
  const assetKinds = new Map();
  const records = [];
  const counts = { thumb: 0, cover: 0, common: 0, links: 0 };
  let offset = 12 + headerLength;

  for (const asset of header.assets) {
    if (!hasExactKeys(asset, ['id', 'kind', 'name', 'added', 'size'])
      || typeof asset.id !== 'string'
      || !UUID.test(asset.id)
      || ids.has(asset.id)
      || (!KINDS.has(asset.kind) && asset.kind !== 'common')
      || typeof asset.name !== 'string'
      || asset.name.length < 1
      || asset.name.length > 255
      || !Number.isSafeInteger(asset.added)
      || asset.added < 0
      || !Number.isSafeInteger(asset.size)
      || asset.size < 12
      || asset.size > MAX_IMAGE
      || offset + asset.size > bytes.byteLength) {
      throw invalid();
    }

    ids.add(asset.id);
    assetKinds.set(asset.id, asset.kind);
    const start = offset;
    offset += asset.size;

    if (asset.kind === 'common') {
      counts.common++;
      continue;
    }

    const image = bytes.subarray(start, offset);
    const png = PNG.every((value, index) => image[index] === value);
    const jpeg = image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
    const webp = image[0] === 0x52 && image[1] === 0x49 && image[2] === 0x46 && image[3] === 0x46
      && image[8] === 0x57 && image[9] === 0x45 && image[10] === 0x42 && image[11] === 0x50;
    if (!png && !jpeg && !webp) throw invalid();

    if (!globalThis.crypto?.subtle) throw new Error('SHA-256 is unavailable in this environment.');
    const digestBytes = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', image));
    const digest = Array.from(digestBytes, value => value.toString(16).padStart(2, '0')).join('');
    counts[asset.kind]++;
    records.push({ id: asset.id, kind: asset.kind, size: asset.size, digest });
  }

  if (offset !== bytes.byteLength) throw invalid();

  const slots = new Set();
  const linkedAssets = new Set();
  const links = [];
  for (const link of header.links) {
    if (!hasExactKeys(link, ['key', 'videoId', 'kind', 'assetId'])
      || typeof link.videoId !== 'string'
      || !VIDEO_ID.test(link.videoId)
      || !KINDS.has(link.kind)
      || link.key !== keyFor(link.videoId, link.kind)
      || typeof link.assetId !== 'string'
      || !UUID.test(link.assetId)
      || slots.has(link.key)
      || linkedAssets.has(link.assetId)
      || assetKinds.get(link.assetId) !== link.kind) {
      throw invalid();
    }
    slots.add(link.key);
    linkedAssets.add(link.assetId);
    links.push({ videoId: link.videoId, kind: link.kind, assetId: link.assetId });
  }
  counts.links = links.length;

  let outsidePlaylist = [];
  if (videoIds !== undefined) {
    let playlist;
    if (Array.isArray(videoIds) || videoIds instanceof Set) playlist = new Set(videoIds);
    else throw new TypeError('videoIds must be an array or Set when supplied.');
    for (const id of playlist) {
      if (typeof id !== 'string' || !VIDEO_ID.test(id)) throw new TypeError('videoIds contains an invalid video ID.');
    }
    outsidePlaylist = links.filter(link => !playlist.has(link.videoId));
  }

  return { counts, bytes: bytes.byteLength, outsidePlaylist, records, links };
}
