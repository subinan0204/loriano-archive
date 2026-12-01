import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSyncStore } from './design-sync-store.mjs';

const MAX_BODY_BYTES = 35 * 1024 * 1024;
const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src blob:; connect-src 'self'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
});
const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
});
const STATIC_FILES = new Map([
  ['/', 'design-sync-lab.html'],
  ['/design-sync-lab.mjs', 'design-sync-lab.mjs'],
  ['/design-sync-client.mjs', 'design-sync-client.mjs'],
  ['/design-sync-crypto.mjs', 'design-sync-crypto.mjs'],
  ['/design-sync-lab.css', 'design-sync-lab.css'],
  ['/design-sync-legacy.mjs', 'design-sync-legacy.mjs'],
]);
const API_METHODS = new Map([
  ['/api/create', 'create'],
  ['/api/makeInvite', 'makeInvite'],
  ['/api/claimInvite', 'claimInvite'],
  ['/api/recover', 'recover'],
  ['/api/revoke', 'revoke'],
  ['/api/push', 'push'],
  ['/api/pull', 'pull'],
  ['/api/getAsset', 'getAsset'],
]);
const HERE = path.dirname(fileURLToPath(import.meta.url));

function normalizeJson(value, seen = new Set(), depth = 0) {
  if (depth > 64) throw new TypeError('Response nesting limit exceeded');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Non-finite response number');
    return value;
  }
  if (typeof value === 'bigint') return value.toString(10);
  if (typeof value === 'undefined') return null;
  if (typeof value !== 'object') throw new TypeError('Unsupported response value');
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new TypeError('Invalid response date');
    return value.toISOString();
  }
  if (Buffer.isBuffer(value)) return value.toString('base64');
  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64');
  }
  if (seen.has(value)) throw new TypeError('Circular response value');
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const result = [];
      for (let i = 0; i < value.length; i += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
        result.push(descriptor && 'value' in descriptor
          ? normalizeJson(descriptor.value, seen, depth + 1)
          : null);
      }
      return result;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Unsupported response object');
    }
    const result = Object.create(null);
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
      if (!descriptor.enumerable || !('value' in descriptor)) continue;
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      result[key] = normalizeJson(descriptor.value, seen, depth + 1);
    }
    return result;
  } finally {
    seen.delete(value);
  }
}

function errorResult(error) {
  const rawCode = error && typeof error === 'object' ? error.code : undefined;
  const code = typeof rawCode === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(rawCode)
    ? rawCode
    : 'INTERNAL_ERROR';
  const rawVersion = error && typeof error === 'object' ? error.currentVersion : undefined;
  const currentVersion = Number.isSafeInteger(rawVersion) && rawVersion >= 0 ? rawVersion : null;
  return { code, currentVersion };
}

function errorStatus(code) {
  if (['INVALID_ARGUMENT', 'INVALID_ARGUMENTS', 'INVALID_REQUEST', 'BAD_REQUEST'].includes(code)) return 400;
  if (['NOT_FOUND', 'ASSET_NOT_FOUND', 'INVITE_NOT_FOUND'].includes(code)) return 404;
  if (['UNAUTHORIZED', 'AUTH_REQUIRED'].includes(code)) return 401;
  if (['FORBIDDEN', 'REVOKED'].includes(code)) return 403;
  if (['VERSION_CONFLICT', 'CONFLICT', 'STALE_VERSION'].includes(code)) return 409;
  if (code === 'RATE_LIMITED') return 429;
  return 500;
}

function sendJson(response, status, value) {
  const bytes = Buffer.from(JSON.stringify(value), 'utf8');
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': bytes.byteLength,
  });
  response.end(bytes);
}

function sendText(response, status, message) {
  const bytes = Buffer.from(message, 'utf8');
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': bytes.byteLength,
  });
  response.end(bytes);
}

async function readJsonBody(request, response) {
  const contentType = request.headers['content-type'];
  if (typeof contentType !== 'string' || !/^application\/json(?:\s*;|\s*$)/i.test(contentType)) {
    request.resume();
    sendJson(response, 415, { code: 'UNSUPPORTED_MEDIA_TYPE', currentVersion: null });
    return { rejected: true };
  }
  const contentLength = request.headers['content-length'];
  if (contentLength !== undefined && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_BODY_BYTES)) {
    request.resume();
    sendJson(response, 413, { code: 'BODY_TOO_LARGE', currentVersion: null });
    return { rejected: true };
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) {
      sendJson(response, 413, { code: 'BODY_TOO_LARGE', currentVersion: null });
      return { rejected: true };
    }
    chunks.push(chunk);
  }
  try {
    return { value: JSON.parse(Buffer.concat(chunks, size).toString('utf8')) };
  } catch {
    sendJson(response, 400, { code: 'INVALID_JSON', currentVersion: null });
    return { rejected: true };
  }
}

function isExpectedRequest(request, expectedHost, expectedOrigin) {
  if (request.headers.host !== expectedHost) return false;
  const origin = request.headers.origin;
  // Origin-less Node clients are permitted only when the Host is the exact bound loopback origin.
  return origin === undefined || origin === expectedOrigin;
}

async function serveStatic(request, response, pathname) {
  const filename = STATIC_FILES.get(pathname);
  if (!filename) {
    sendText(response, 404, 'Not found');
    return;
  }
  try {
    const root = await realpath(HERE);
    const resolved = await realpath(path.join(HERE, filename));
    if (path.dirname(resolved) !== root || path.basename(resolved) !== filename) {
      sendText(response, 404, 'Not found');
      return;
    }
    const bytes = await readFile(resolved);
    const ext = path.extname(filename).toLowerCase();
    response.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'Content-Length': bytes.byteLength,
    });
    if (request.method === 'HEAD') response.end();
    else response.end(bytes);
  } catch {
    sendText(response, 404, 'Not found');
  }
}

export async function startLoopback({ port = 43191, store = createSyncStore() } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError('port must be an integer from 1 to 65535');
  }
  if (!store || typeof store !== 'object') throw new TypeError('store must be a sync store object');

  const expectedHost = `127.0.0.1:${port}`;
  const origin = `http://${expectedHost}`;
  const server = createServer(async (request, response) => {
    if (!isExpectedRequest(request, expectedHost, origin)) {
      sendText(response, 403, 'Forbidden');
      request.resume();
      return;
    }

    let pathname;
    try {
      const requestUrl = new URL(request.url ?? '/', origin);
      if (requestUrl.origin !== origin || !requestUrl.pathname.startsWith('/')) {
        sendText(response, 400, 'Bad request');
        return;
      }
      pathname = requestUrl.pathname;
    } catch {
      sendText(response, 400, 'Bad request');
      return;
    }

    if (STATIC_FILES.has(pathname) && (request.method === 'GET' || request.method === 'HEAD')) {
      await serveStatic(request, response, pathname);
      return;
    }

    const methodName = API_METHODS.get(pathname);
    if (methodName) {
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED', currentVersion: null });
        request.resume();
        return;
      }
      const body = await readJsonBody(request, response);
      if (body.rejected) return;
      if (!Array.isArray(body.value)) {
        sendJson(response, 400, { code: 'INVALID_ARGUMENTS', currentVersion: null });
        return;
      }
      const method = store[methodName];
      if (typeof method !== 'function') {
        sendJson(response, 501, { code: 'METHOD_UNAVAILABLE', currentVersion: null });
        return;
      }
      try {
        const value = await method.apply(store, body.value);
        sendJson(response, 200, { value: normalizeJson(value) });
      } catch (error) {
        const result = errorResult(error);
        sendJson(response, errorStatus(result.code), result);
      }
      return;
    }

    sendText(response, 404, 'Not found');
  });

  await new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });

  let closePromise;
  const close = () => {
    if (closePromise) return closePromise;
    closePromise = new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections?.();
      server.closeAllConnections?.();
    });
    return closePromise;
  };
  return { origin, close };
}

const isDirectExecution = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  startLoopback().then(({ origin }) => {
    console.log(`Design sync loopback service listening at ${origin}`);
  }).catch(() => {
    console.error('Design sync loopback service failed to start');
    process.exitCode = 1;
  });
}
