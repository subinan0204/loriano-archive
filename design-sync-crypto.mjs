// LORIANO sync wire format v1. Requires a browser secure context or Node 22+.
// Recovery codes and pairing codes are bearer secrets. Keep them off the server.
const DOMAIN = 'loriano-design-sync/v1';
const RECOVERY_PREFIX = 'LOR1R';
const INVITE_PREFIX = 'LOR1P';
const ID_BYTES = 16;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_CONTEXT_BYTES = 4096;
const MAX_SLOT_FIELD_BYTES = 1024;
const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const utf8 = new TextEncoder();

const subtle = () => globalThis.crypto.subtle;
const frame = (...fields) => utf8.encode(JSON.stringify([DOMAIN, ...fields]));
const encodedLength = (length) => Math.ceil(length * 4 / 3);

function toBase64url(bytes) {
  const chunks = [];
  // Each non-final chunk must contain a multiple of three bytes.
  const chunkSize = 24576;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const binary = String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    chunks.push(btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  }
  return chunks.join('');
}

function fromBase64url(value, minBytes, maxBytes = minBytes, label = 'value') {
  if (typeof value !== 'string' || value.length < encodedLength(minBytes) ||
      value.length > encodedLength(maxBytes) || /[^A-Za-z0-9_-]/.test(value)) {
    throw new TypeError(`Invalid ${label} encoding or length`);
  }
  const remainder = value.length % 4;
  const last = BASE64URL.indexOf(value.at(-1));
  if (remainder === 1 || (remainder === 2 && (last & 15) !== 0) ||
      (remainder === 3 && (last & 3) !== 0)) {
    throw new TypeError(`Invalid ${label} encoding`);
  }
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function validateId(value, label) {
  fromBase64url(value, ID_BYTES, ID_BYTES, label);
}

function byteView(value) {
  if (ArrayBuffer.isView(value) && value.buffer instanceof ArrayBuffer) {
    value = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  } else if (value instanceof ArrayBuffer) {
    value = new Uint8Array(value);
  } else {
    throw new TypeError('Expected an ArrayBuffer or ArrayBuffer view');
  }
  if (value.byteLength > MAX_BYTES) throw new RangeError('Bytes exceed the 64 MiB limit');
  return value;
}

export function randomToken(bytes = KEY_BYTES) {
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > 65536) {
    throw new RangeError('Token length must be an integer between 1 and 65536 bytes');
  }
  return toBase64url(globalThis.crypto.getRandomValues(new Uint8Array(bytes)));
}

function importMaterial(raw) {
  return subtle().importKey('raw', raw, 'HKDF', false, ['deriveBits', 'deriveKey']);
}

function kdf(vaultId, purpose, ...scope) {
  return { name: 'HKDF', hash: 'SHA-256', salt: frame('salt', vaultId),
    info: frame('key', purpose, ...scope) };
}

async function deriveToken(raw, vaultId, purpose, ...scope) {
  const bits = await subtle().deriveBits(kdf(vaultId, purpose, ...scope),
    await importMaterial(raw), KEY_BYTES * 8);
  return toBase64url(new Uint8Array(bits));
}

async function deriveAes(raw, vaultId, purpose, usage, ...scope) {
  return subtle().deriveKey(kdf(vaultId, purpose, ...scope), await importMaterial(raw),
    { name: 'AES-GCM', length: KEY_BYTES * 8 }, false, [usage]);
}

function parseCode(code, prefix, sizes, labels) {
  const length = prefix.length + sizes.length + sizes.reduce((sum, n) => sum + encodedLength(n), 0);
  if (typeof code !== 'string' || code.length !== length) throw new TypeError('Invalid code length');
  const [actualPrefix, ...parts] = code.split('.');
  if (actualPrefix !== prefix || parts.length !== sizes.length) throw new TypeError('Invalid code format');
  return parts.map((part, i) => [part, fromBase64url(part, sizes[i], sizes[i], labels[i])]);
}

export async function makeVault() {
  const vaultId = randomToken(ID_BYTES);
  const rootKey = randomToken(KEY_BYTES);
  const recoveryCode = `${RECOVERY_PREFIX}.${vaultId}.${rootKey}`;
  const { recoveryProof } = await readRecovery(recoveryCode);
  return { vaultId, rootKey, recoveryCode, recoveryProof };
}

export async function readRecovery(code) {
  const [[vaultId], [rootKey, rootBytes]] = parseCode(code, RECOVERY_PREFIX,
    [ID_BYTES, KEY_BYTES], ['vault ID', 'root key']);
  const recoveryProof = await deriveToken(rootBytes, vaultId, 'recovery-proof');
  return { vaultId, rootKey, recoveryProof };
}

export async function makeInvite(vaultId, rootKey) {
  validateId(vaultId, 'vault ID');
  const rootBytes = fromBase64url(rootKey, KEY_BYTES, KEY_BYTES, 'root key');
  const inviteId = randomToken(ID_BYTES);
  const seed = randomToken(KEY_BYTES);
  const code = `${INVITE_PREFIX}.${vaultId}.${inviteId}.${seed}`;
  const seedBytes = fromBase64url(seed, KEY_BYTES);
  const [claimProof, wrapKey] = await Promise.all([
    deriveToken(seedBytes, vaultId, 'pair-claim', inviteId),
    deriveAes(seedBytes, vaultId, 'pair-wrap', 'encrypt', inviteId),
  ]);
  const wrappedKey = await encrypt(wrapKey, frame('pair-wrap', vaultId, inviteId), rootBytes);
  return { code, inviteId, claimProof, wrappedKey };
}

export async function readInvite(code) {
  const [[vaultId], [inviteId], [seed, seedBytes]] = parseCode(code, INVITE_PREFIX,
    [ID_BYTES, ID_BYTES, KEY_BYTES], ['vault ID', 'invite ID', 'invite seed']);
  const claimProof = await deriveToken(seedBytes, vaultId, 'pair-claim', inviteId);
  return { vaultId, inviteId, claimProof, seed };
}

export async function openInvite(inviteInfo, wrappedKey) {
  const { vaultId, inviteId, seed } = inviteInfo;
  validateId(vaultId, 'vault ID');
  validateId(inviteId, 'invite ID');
  const seedBytes = fromBase64url(seed, KEY_BYTES, KEY_BYTES, 'invite seed');
  const encrypted = decodeEnvelope(wrappedKey, KEY_BYTES, KEY_BYTES);
  const wrapKey = await deriveAes(seedBytes, vaultId, 'pair-wrap', 'decrypt', inviteId);
  const rootBytes = await decrypt(wrapKey, frame('pair-wrap', vaultId, inviteId), encrypted);
  return toBase64url(rootBytes);
}

function validateSlotField(value, label) {
  if (typeof value !== 'string' || !value.length || value.length > MAX_SLOT_FIELD_BYTES ||
      utf8.encode(value).byteLength > MAX_SLOT_FIELD_BYTES) {
    throw new TypeError(`Invalid ${label}: expected a nonempty string up to 1024 UTF-8 bytes`);
  }
}

export async function slotKey(vaultId, rootKey, videoId, kind) {
  validateId(vaultId, 'vault ID');
  const rootBytes = fromBase64url(rootKey, KEY_BYTES, KEY_BYTES, 'root key');
  validateSlotField(videoId, 'video ID');
  validateSlotField(kind, 'slot kind');
  return deriveToken(rootBytes, vaultId, 'slot-id', videoId, kind);
}

export async function assetKey(vaultId, rootKey, bytes) {
  validateId(vaultId, 'vault ID');
  const rootBytes = fromBase64url(rootKey, KEY_BYTES, KEY_BYTES, 'root key');
  const digest = new Uint8Array(await subtle().digest('SHA-256', byteView(bytes)));
  return deriveToken(rootBytes, vaultId, 'asset-id', toBase64url(digest));
}

// Canonical JSON for AAD: own enumerable data properties only, sorted object keys,
// ordered arrays, and no implicit coercion (e.g. NaN, holes, functions or toJSON).
function contextString(value) {
  let nodes = 0;
  function getData(object, key) {
    const item = Object.getOwnPropertyDescriptor(object, key);
    if (!item?.enumerable || !Object.hasOwn(item, 'value')) throw new TypeError('Invalid context property');
    return item.value;
  }
  function quote(value) {
    if (value.length > MAX_CONTEXT_BYTES) throw new RangeError('Context exceeds the 4096-byte limit');
    return JSON.stringify(value);
  }
  function stringify(item, depth) {
    if (++nodes > 512 || depth > 16) throw new RangeError('Context is too complex');
    if (typeof item === 'string') return quote(item);
    if (item === null || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))) {
      return JSON.stringify(item);
    }
    if (Array.isArray(item)) {
      if (item.length > 512) throw new RangeError('Context is too complex');
      const parts = [];
      for (let i = 0; i < item.length; i++) parts.push(stringify(getData(item, i), depth + 1));
      return `[${parts.join(',')}]`;
    }
    if (item && typeof item === 'object') {
      const proto = Object.getPrototypeOf(item);
      if (proto === Object.prototype || proto === null) {
        const keys = Object.keys(item).sort();
        if (keys.length > 512) throw new RangeError('Context is too complex');
        return `{${keys.map(key => `${quote(key)}:${stringify(getData(item, key), depth + 1)}`).join(',')}}`;
      }
    }
    throw new TypeError('Context must be JSON data');
  }
  const serialized = stringify(value, 0);
  if (serialized.length > MAX_CONTEXT_BYTES || utf8.encode(serialized).length > MAX_CONTEXT_BYTES) {
    throw new RangeError('Context exceeds the 4096-byte limit');
  }
  return serialized;
}

function gcm(iv, aad) {
  return { name: 'AES-GCM', iv, additionalData: aad, tagLength: TAG_BYTES * 8 };
}

async function encrypt(key, aad, bytes) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = new Uint8Array(await subtle().encrypt(gcm(iv, aad), key, bytes));
  return { iv: toBase64url(iv), ct: toBase64url(ct) };
}

function decodeEnvelope(envelope, minBytes, maxBytes) {
  if (!envelope || typeof envelope !== 'object' ||
      Object.keys(envelope).length !== 2 || !Object.hasOwn(envelope, 'iv') || !Object.hasOwn(envelope, 'ct')) {
    throw new TypeError('Expected an envelope with iv and ct');
  }
  const iv = fromBase64url(envelope.iv, IV_BYTES, IV_BYTES, 'IV');
  const ct = fromBase64url(envelope.ct, minBytes + TAG_BYTES, maxBytes + TAG_BYTES, 'ciphertext');
  return { iv, ct };
}

async function decrypt(key, aad, { iv, ct }) {
  return new Uint8Array(await subtle().decrypt(gcm(iv, aad), key, ct));
}

export async function seal(vaultId, rootKey, context, bytes) {
  validateId(vaultId, 'vault ID');
  const rootBytes = fromBase64url(rootKey, KEY_BYTES, KEY_BYTES, 'root key');
  const data = byteView(bytes);
  const aad = frame('vault-seal', vaultId, contextString(context));
  const key = await deriveAes(rootBytes, vaultId, 'vault-seal', 'encrypt');
  return encrypt(key, aad, data);
}

export async function unseal(vaultId, rootKey, context, envelope) {
  validateId(vaultId, 'vault ID');
  const rootBytes = fromBase64url(rootKey, KEY_BYTES, KEY_BYTES, 'root key');
  const aad = frame('vault-seal', vaultId, contextString(context));
  const encrypted = decodeEnvelope(envelope, 0, MAX_BYTES);
  const key = await deriveAes(rootBytes, vaultId, 'vault-seal', 'decrypt');
  return decrypt(key, aad, encrypted);
}
