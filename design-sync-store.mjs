import { createHash, timingSafeEqual } from 'node:crypto';

// In-memory reference only. Counts (including used invite IDs and revoked device
// IDs) are lifetime limits per vault, except maxVaults. Size limits are decoded
// bytes: per-envelope limits apply to ct; aggregate limits include ct and iv of
// log entries, unique assets and unclaimed invitations. A successful claim or
// expiry observed on makeInvite frees the wrapped-key bytes, not the invite ID.
const DEFAULT_LIMITS = Object.freeze({
  maxVaults: 64,
  maxDevices: 64,
  maxInvites: 128,
  maxOps: 10_000,
  maxSlots: 2_048,
  maxAssets: 512,
  maxBodyBytes: 64 * 1024,
  maxAssetBytes: 2 * 1024 * 1024,
  maxWrappedKeyBytes: 4 * 1024,
  maxIvBytes: 12,
  maxVaultBytes: 8 *  1024 * 1024,
  maxTotalBytes: 64 * 1024 * 1024,
  maxInviteTtlMs: 10 * 60_000,
  maxPullLimit: 1_000,
});

const DUMMY_DIGEST = Buffer.alloc(32);
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const EMPTY = Object.freeze({});

function fail(code, message, currentVersion) {
  const error = new Error(message);
  error.code = code;
  if (code === 'conflict') error.currentVersion = currentVersion;
  throw error;
}

function unauthorized() {
  fail('unauthorized', 'Authentication failed');
}

// Parse ordinary JSON-like records; do not retain caller-owned references.
function fields(value, name, allowed) {
  if (value === null || typeof value !== 'object') fail('invalid', `Invalid ${name}`);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) fail('invalid', `Invalid ${name}`);
  const clean = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (!allowed.includes(key)) fail('invalid', `Unexpected field in ${name}`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) fail('invalid', `Invalid ${name} field`);
    clean[key] = descriptor.value;
  }
  return clean;
}

function decode(value, maxBytes) {
  if (typeof value !== 'string' || value.length === 0 ||
      value.length > Math.ceil(maxBytes * 4 / 3) || !BASE64URL.test(value)) return null;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length && bytes.length <= maxBytes && bytes.toString('base64url') === value ? bytes : null;
}

function fixed(value, length) {
  return decode(value, length)?.length === length;
}

function id(value, length, name) {
  if (!fixed(value, length)) fail('invalid', `Invalid ${name}`);
  return value;
}

function digest(kind, vaultId, value) {
  if (!fixed(value, 32)) return null;
  return createHash('sha256').update(kind).update('\0').update(vaultId).update('\0')
    .update(value, 'base64url').digest();
}

function requiredDigest(kind, vaultId, value) {
  const valueHash = digest(kind, vaultId, value);
  if (!valueHash) fail('invalid', `Invalid ${kind}`);
  return valueHash;
}

function matches(candidate, stored) {
  return timingSafeEqual(candidate ?? DUMMY_DIGEST, stored ?? DUMMY_DIGEST) &&
    candidate !== null && stored != null;
}

function integer(value, min, name) {
  if (!Number.isSafeInteger(value) || value < min) fail('invalid', `Invalid ${name}`);
  return value;
}

function envelope(value, name, maxCt, maxIv) {
  const { iv, ct } = fields(value, name, ['iv', 'ct']);
  const ivBytes = decode(iv, maxIv)?.length;
  const ctBytes = decode(ct, maxCt)?.length;
  if (ivBytes !== 12 || !ctBytes || ctBytes < 16) fail('invalid', `Invalid ${name} envelope`);
  return { data: { iv, ct }, bytes: ivBytes + ctBytes };
}

function sameEnvelope(a, b) {
  return a.iv === b.iv && a.ct === b.ct;
}

function entryCopy(entry) {
  return { ...entry, body: { ...entry.body } };
}

/**
 * Returns a synchronous, process-local store. Mutations other than push and
 * claimInvite return undefined. No persistence or network transport is used.
 *
 * invalid: malformed input or overlong ciphertext/TTL. quota: a count or
 * aggregate byte budget is exhausted. already_exists: duplicate vault, invite,
 * device ID or device token (even if consumed/revoked). unauthorized: missing
 * vault, invalid auth/proof, or unavailable invite. not_found: missing active
 * device or asset. replay: an existing opId has a different operation body.
 * conflict: a stale slot CAS; currentVersion is its current version (0 if new).
 * asset_exists: this opaque asset ID already has a different ciphertext. The
 * client must decrypt and verify the existing asset before referencing it.
 */
export function createSyncStore({ now = Date.now, limits = {} } = {}) {
  if (typeof now !== 'function') fail('invalid', 'Invalid clock');
  const overrides = fields(limits, 'limits', Object.keys(DEFAULT_LIMITS));
  const cap = { ...DEFAULT_LIMITS, ...overrides };
  for (const key of Object.keys(cap)) integer(cap[key], key === 'maxPullLimit' ? 1 : 0, key);
  if (cap.maxOps > 0xffffffff) fail('invalid', 'Invalid maxOps');

  const vaults = new Map();
  let totalBytes = 0;

  function clock() {
    return integer(now(), 0, 'clock');
  }

  function activeVault(vaultId, token, includeDevice = false) {
    const vault = fixed(vaultId, 16) ? vaults.get(vaultId) : undefined;
    const candidate = vault ? digest('deviceToken', vaultId, token) : null;
    let active = null;
    if (vault?.devices.size) {
      for (const [id,device] of vault.devices) {
        if (matches(candidate, device.hash) && !device.revoked) active = id;
      }
    } else {
      matches(candidate, null);
    }
    if (!active) unauthorized();
    return includeDevice ? {vault,deviceId:active} : vault;
  }

  function registration(vaultId, values) {
    return {
      deviceId: id(values.deviceId, 16, 'deviceId'),
      hash: requiredDigest('deviceToken', vaultId, values.deviceToken),
    };
  }

  function checkRegistration(vault, { deviceId, hash }) {
    let tokenExists = false;
    for (const device of vault.devices.values()) {
      if (matches(hash, device.hash)) tokenExists = true;
    }
    if (vault.devices.has(deviceId) || tokenExists) fail('already_exists', 'Device ID or token already used');
    if (vault.devices.size >= cap.maxDevices) fail('quota', 'Device limit reached');
  }

  function addDevice(vault, { deviceId, hash }) {
    vault.devices.set(deviceId, { hash, revoked: false });
  }

  function checkBytes(vault, delta) {
    if (delta > cap.maxVaultBytes - vault.bytes || delta > cap.maxTotalBytes - totalBytes) {
      fail('quota', 'Ciphertext byte limit reached');
    }
  }

  function addBytes(vault, delta) {
    vault.bytes += delta;
    totalBytes += delta;
  }

  function clearInvite(vault, invite) {
    addBytes(vault, -invite.key.bytes);
    invite.key = null;
    invite.hash = null;
  }

  function create(input) {
    const values = fields(input, 'vault', ['vaultId', 'recoveryProof', 'deviceId', 'deviceToken']);
    const vaultId = id(values.vaultId, 16, 'vaultId');
    const recovery = requiredDigest('recoveryProof', vaultId, values.recoveryProof);
    const device = registration(vaultId, values);
    if (vaults.has(vaultId)) fail('already_exists', 'Vault ID already used');
    if (vaults.size >= cap.maxVaults || !cap.maxDevices) fail('quota', 'Vault or device limit reached');
    const vault = {
      recovery, devices: new Map(), invites: new Map(), log: [], byOp: new Map(),
      versions: new Map(), assets: new Map(), bytes: 0,
    };
    addDevice(vault, device);
    vaults.set(vaultId, vault);
  }

  function makeInvite(vaultId, token, input) {
    activeVault(vaultId, token);
    const values = fields(input, 'invite', ['inviteId', 'claimProof', 'wrappedKey', 'ttlMs']);
    const inviteId = id(values.inviteId, 16, 'inviteId');
    const hash = requiredDigest('claimProof', vaultId, values.claimProof);
    const key = envelope(values.wrappedKey, 'wrappedKey', cap.maxWrappedKeyBytes, cap.maxIvBytes);
    const ttl = integer(values.ttlMs, 1, 'ttlMs');
    if (ttl > cap.maxInviteTtlMs) fail('invalid', 'Invite TTL exceeds maximum');
    const start = clock();
    const expiresAt = integer(start + ttl, 1, 'expiry');
    const {vault,deviceId} = activeVault(vaultId, token, true);
    if (vault.invites.has(inviteId)) fail('already_exists', 'Invite ID already used');
    if (vault.invites.size >= cap.maxInvites) fail('quota', 'Invite limit reached');
    const expired = [];
    let reclaim = 0;
    for (const invite of vault.invites.values()) {
      if (invite.key && invite.expiresAt <= start) {
        expired.push(invite);
        reclaim += invite.key.bytes;
      }
    }
    checkBytes(vault, key.bytes - reclaim);
    for (const invite of expired) clearInvite(vault, invite);
    vault.invites.set(inviteId, {hash,key,expiresAt,createdBy:deviceId});
    addBytes(vault, key.bytes);
  }

  function claimInvite(vaultId, input) {
    const values = fields(input, 'invite claim', ['inviteId', 'claimProof', 'deviceId', 'deviceToken']);
    const inviteId = id(values.inviteId, 16, 'inviteId');
    const vault = fixed(vaultId, 16) ? vaults.get(vaultId) : undefined;
    const hash = vault ? digest('claimProof', vaultId, values.claimProof) : null;
    const initial = vault?.invites.get(inviteId);
    if (!matches(hash, initial?.hash)) unauthorized();
    const time = clock();
    const invite = vault.invites.get(inviteId);
    if (!invite.key || invite.expiresAt <= time) unauthorized();
    const device = registration(vaultId, values);
    checkRegistration(vault, device);
    const wrappedKey = { ...invite.key.data };
    addDevice(vault, device);
    clearInvite(vault, invite);
    return { wrappedKey };
  }

  function recover(vaultId, input) {
    const values = fields(input, 'recovery', ['recoveryProof', 'deviceId', 'deviceToken']);
    const vault = fixed(vaultId, 16) ? vaults.get(vaultId) : undefined;
    const hash = vault ? digest('recoveryProof', vaultId, values.recoveryProof) : null;
    if (!matches(hash, vault?.recovery)) unauthorized();
    const device = registration(vaultId, values);
    checkRegistration(vault, device);
    addDevice(vault, device);
  }

  function revoke(vaultId, token, input) {
    activeVault(vaultId, token);
    const values = fields(input, 'revocation', ['deviceId']);
    const deviceId = id(values.deviceId, 16, 'deviceId');
    const vault = activeVault(vaultId, token);
    const device = vault.devices.get(deviceId);
    if (!device || device.revoked) fail('not_found', 'Active device not found');
    device.revoked = true;
    for(const invite of vault.invites.values()) {
      if(invite.key && invite.createdBy===deviceId) clearInvite(vault,invite);
    }
  }

  function push(vaultId, token, input) {
    activeVault(vaultId, token);
    const values = fields(input, 'operation', ['opId', 'slotId', 'expectedVersion', 'body', 'assetId', 'asset']);
    const opId = id(values.opId, 16, 'opId');
    const slotId = id(values.slotId, 32, 'slotId');
    const expectedVersion = integer(values.expectedVersion, 0, 'expectedVersion');
    const body = envelope(values.body, 'body', cap.maxBodyBytes, cap.maxIvBytes);
    const assetId = values.assetId == null && !Object.hasOwn(values, 'assetId') ? null : values.assetId;
    if (assetId !== null) id(assetId, 32, 'assetId');
    let inlineAsset = null;
    if (values.asset !== undefined) {
      const asset = fields(values.asset, 'asset', ['id', 'body']);
      if (assetId === null || asset.id !== assetId) fail('invalid', 'Inline asset must match assetId');
      inlineAsset = envelope(asset.body, 'asset body', cap.maxAssetBytes, cap.maxIvBytes);
    }

    const vault = activeVault(vaultId, token);
    const old = vault.byOp.get(opId);
    if (old) {
      const entry = old.entry;
      if (entry.slotId !== slotId || old.expectedVersion !== expectedVersion ||
          entry.assetId !== assetId || !sameEnvelope(entry.body, body.data)) {
        fail('replay', 'Operation ID already used for a different payload');
      }
      return entryCopy(entry);
    }

    const currentVersion = vault.versions.get(slotId) ?? 0;
    if (currentVersion !== expectedVersion) fail('conflict', 'Slot version does not match', currentVersion);
    const existingAsset = assetId === null ? undefined : vault.assets.get(assetId);
    if (assetId !== null && !inlineAsset && !existingAsset) fail('not_found', 'Asset not found');
    if (inlineAsset && existingAsset && !sameEnvelope(existingAsset, inlineAsset.data)) {
      fail('asset_exists', 'Asset ID already has immutable ciphertext');
    }
    const newAsset = inlineAsset && !existingAsset ? inlineAsset : null;
    if (vault.log.length >= cap.maxOps || (!currentVersion && vault.versions.size >= cap.maxSlots) ||
        (newAsset && vault.assets.size >= cap.maxAssets)) fail('quota', 'Operation, slot or asset limit reached');
    const delta = body.bytes + (newAsset?.bytes ?? 0);
    checkBytes(vault, delta);

    const entry = {
      opId, slotId, version: currentVersion + 1, seq: vault.log.length + 1,
      body: body.data, assetId,
    };
    if (newAsset) vault.assets.set(assetId, newAsset.data);
    vault.log.push(entry);
    vault.byOp.set(opId, { entry, expectedVersion });
    vault.versions.set(slotId, entry.version);
    addBytes(vault, delta);
    return entryCopy(entry);
  }

  function pull(vaultId, token, input = EMPTY) {
    activeVault(vaultId, token);
    const { after = 0, limit = 100 } = fields(input, 'pull options', ['after', 'limit']);
    integer(after, 0, 'after');
    const pageSize = Math.min(integer(limit, 1, 'limit'), cap.maxPullLimit);
    const vault = activeVault(vaultId, token);
    const ops = vault.log.slice(after, after + pageSize).map(entryCopy);
    const cursor = ops.length ? ops[ops.length - 1].seq : after;
    return { ops, cursor, more: cursor < vault.log.length };
  }

  function getAsset(vaultId, token, assetId) {
    const vault = activeVault(vaultId, token);
    const asset = vault.assets.get(id(assetId, 32, 'assetId'));
    if (!asset) fail('not_found', 'Asset not found');
    return { ...asset };
  }

  return { create, makeInvite, claimInvite, recover, revoke, push, pull, getAsset };
}
