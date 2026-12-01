import { startVault, joinVault, recoverVault } from './design-sync-client.mjs';

const byId = (id) => document.getElementById(id);
const videoLabels = {
  SYNTHETIC01: '합성 동영상 01',
  SYNTHETIC02: '합성 동영상 02',
};
const kindLabels = { thumb: '썸네일', cover: '커버 이미지' };
const actionLabels = { set: '이미지 추가 / 교체', unlink: '슬롯 연결 해제', delete: '시연 항목 삭제' };
const localImages = new Map();
const localTombstones = new Set();
let client = null;
let recoveryCode = '';
let pairCode = '';
let selectedVideo = 'SYNTHETIC01';
let selectedKind = 'thumb';
let syntheticSequence = 0;
let toastTimer = 0;
let lastSnapshot = { state: 'idle', lastSync: null, pending: 0, conflicts: [], items: [], vaultId: null, deviceId: null };

function slotKey(videoId, kind) { return `${videoId}:${kind}`; }

const API_METHODS = new Set(['create', 'makeInvite', 'claimInvite', 'recover', 'revoke', 'push', 'pull', 'getAsset']);
const transport = new Proxy(Object.create(null), {
  get(_target, method) {
    if (typeof method !== 'string' || !API_METHODS.has(method)) return undefined;
    return async (...args) => {
      const response = await fetch(`/api/${method}`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(args),
      });
      let data;
      try { data = await response.json(); }
      catch { throw new Error(`랩 서버가 JSON 응답을 반환하지 않았습니다 (HTTP ${response.status}).`); }
      if (!response.ok || !data || !Object.prototype.hasOwnProperty.call(data, 'value')) {
        const error = new Error(data?.message || `요청을 처리하지 못했습니다 (HTTP ${response.status}).`);
        error.code = data?.code;
        error.currentVersion = data?.currentVersion;
        throw error;
      }
      return data.value;
    };
  },
});

function notify(message) {
  const toast = byId('toast');
  toast.textContent = message;
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { toast.hidden = true; }, 3200);
}

function formatTime(value) {
  if (value === null || value === undefined || value === '') return '없음';
  let date;
  if (typeof value === 'number') date = new Date(value);
  else if (/^\d+$/.test(String(value))) date = new Date(Number(value));
  else date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function stateMessage(state) {
  const messages = {
    idle: '아직 동기화를 시작하지 않았습니다. 시작 전에는 일반 페이지 상태입니다.',
    offline: '오프라인 시뮬레이션 중입니다. 변경사항은 연결이 복구될 때까지 대기합니다.',
    syncing: '변경사항을 동기화하고 있습니다.',
    synced: '시연 공간이 동기화되었습니다.',
    conflict: '충돌이 있습니다. 각 항목에서 유지할 버전을 선택하세요.',
    error: '요청을 처리하지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.',
  };
  return messages[state] || '동기화 상태를 확인할 수 없습니다.';
}

function pendingValue(pending) {
  if (Array.isArray(pending)) return pending.length;
  const count = Number(pending);
  return Number.isFinite(count) ? Math.max(0, count) : 0;
}

function updateStatus(snapshot = lastSnapshot) {
  const statusCard = document.querySelector('.status-card');
  const state = snapshot?.state || 'idle';
  statusCard.dataset.state = state;
  byId('status-message').textContent = stateMessage(state);
  byId('last-sync').textContent = formatTime(snapshot?.lastSync);
  byId('pending-count').textContent = String(pendingValue(snapshot?.pending));
  byId('sync-button').disabled = !client;
  byId('pair-button').disabled = !client;
  byId('add-image-button').disabled = !client;
  byId('unlink-button').disabled = !client;
  byId('delete-button').disabled = !client;
  byId('offline-toggle').disabled = !client;
  byId('conflict-count').textContent = `충돌 ${Array.isArray(snapshot?.conflicts) ? snapshot.conflicts.length : 0}`;
}

function drawPlaceholder(canvas, caption) {
  const context = canvas.getContext('2d');
  const width = canvas.width;
  const height = canvas.height;
  context.clearRect(0, 0, width, height);
  context.fillStyle = '#edf1ed';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#dce6de';
  context.beginPath();
  context.arc(width * .5, height * .43, 31, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = '#a8b9ad';
  context.beginPath();
  context.moveTo(width * .46, height * .35);
  context.lineTo(width * .46, height * .51);
  context.lineTo(width * .58, height * .43);
  context.closePath();
  context.fill();
  context.fillStyle = '#75847a';
  context.font = '600 13px sans-serif';
  context.textAlign = 'center';
  context.fillText(caption, width / 2, height * .78);
}

function toUint8Array(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (Array.isArray(bytes)) return new Uint8Array(bytes);
  if (bytes && bytes.type === 'Buffer' && Array.isArray(bytes.data)) return new Uint8Array(bytes.data);
  return null;
}

async function paintAsset(canvas, asset, fallbackCaption) {
  const bytes = toUint8Array(asset?.bytes);
  if (!asset || !bytes || !bytes.byteLength) {
    drawPlaceholder(canvas, fallbackCaption);
    return false;
  }
  try {
    const blob = new Blob([bytes], { type: asset.mime || 'image/png' });
    const bitmap = await createImageBitmap(blob);
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, canvas.width, canvas.height);
    const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
    const drawnWidth = bitmap.width * scale;
    const drawnHeight = bitmap.height * scale;
    context.drawImage(bitmap, (canvas.width - drawnWidth) / 2, (canvas.height - drawnHeight) / 2, drawnWidth, drawnHeight);
    bitmap.close?.();
    return true;
  } catch {
    drawPlaceholder(canvas, '미리보기를 표시할 수 없음');
    return false;
  }
}

async function refreshPreviews() {
  const key = slotKey(selectedVideo, selectedKind);
  const local = localImages.get(key) || null;
  let localCaption = local
    ? (lastSnapshot?.state === 'synced' && pendingValue(lastSnapshot?.pending) === 0 ? '이 기기의 합성 이미지' : '이 기기에서 대기 중인 합성 이미지')
    : '아직 로컬 변경이 없습니다';
  if (localTombstones.has(key)) localCaption = '이 기기에서 슬롯 변경 대기 중';
  await paintAsset(byId('local-preview'), local, local ? '' : '로컬 이미지 없음');
  byId('local-preview-caption').textContent = localCaption;

  let remote = null;
  if (client) {
    try { remote = await client.getImage(selectedVideo, selectedKind); }
    catch { remote = null; }
  }
  const shownRemote = remote && toUint8Array(remote.bytes) ? remote : null;
  await paintAsset(byId('remote-preview'), shownRemote, shownRemote ? '' : '동기화된 이미지 없음');
  byId('remote-preview-caption').textContent = shownRemote ? `${shownRemote.mime || '이미지'} · 동기화된 보관함` : '동기화된 이미지가 없습니다';
}

function clearNode(node) { while (node.firstChild) node.removeChild(node.firstChild); }
function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function renderQueue(snapshot) {
  const container = byId('conflict-list');
  clearNode(container);
  const conflicts = Array.isArray(snapshot?.conflicts) ? snapshot.conflicts : [];
  const items = Array.isArray(snapshot?.items) ? snapshot.items : [];
  if (!conflicts.length && !items.length) {
    container.append(makeElement('p', 'empty-state', '아직 충돌이 없습니다. 동기화 결과가 여기에 표시됩니다.'));
    return;
  }
  for (const conflict of conflicts) {
    const row = makeElement('div', 'conflict-row');
    const title = makeElement('div', 'conflict-title');
    title.append(makeElement('strong', '', `${videoLabels[conflict.videoId] || '합성 동영상'} · ${kindLabels[conflict.kind] || conflict.kind || '슬롯'}`));
    title.append(makeElement('small', '', conflict.videoId || ''));
    const state = makeElement('span', 'conflict-state', `버전 충돌 · 현재 버전 ${conflict.currentVersion ?? '확인 중'}`);
    const actions = makeElement('div', 'conflict-actions');
    for (const [value, label] of [['keep-local', '로컬 유지'], ['keep-remote', '원격 유지']]) {
      const button = makeElement('button', 'button button-outline', label);
      button.type = 'button';
      button.dataset.resolve = value;
      button.dataset.videoId = conflict.videoId || '';
      button.dataset.kind = conflict.kind || '';
      actions.append(button);
    }
    row.append(title, state, actions);
    container.append(row);
  }
  for (const item of items) {
    const row = makeElement('div', 'item-row');
    const main = makeElement('div', 'item-main');
    main.append(makeElement('strong', '', `${videoLabels[item.videoId] || '합성 동영상'} · ${kindLabels[item.kind] || item.kind || '슬롯'}`));
    main.append(makeElement('small', '', item.videoId || ''));
    const action = makeElement('span', 'item-action', actionLabels[item.action] || item.action || '변경 대기');
    const version = makeElement('span', 'item-version', `버전 ${item.version ?? '—'}`);
    row.append(main, action, version);
    container.append(row);
  }
}

async function refreshSnapshot() {
  if (!client) {
    lastSnapshot = { state: 'idle', lastSync: null, pending: 0, conflicts: [], items: [], vaultId: null, deviceId: null };
    updateStatus(lastSnapshot);
    renderQueue(lastSnapshot);
    await refreshPreviews();
    return lastSnapshot;
  }
  try {
    lastSnapshot = await client.snapshot();
    updateStatus(lastSnapshot);
    renderQueue(lastSnapshot);
    if (lastSnapshot?.vaultId) {
      byId('vault-id').textContent = String(lastSnapshot.vaultId);
      byId('vault-id-line').hidden = false;
    }
    await refreshPreviews();
    return lastSnapshot;
  } catch (error) {
    showError(error);
    return lastSnapshot;
  }
}

function showError(error) {
  const codeText = error?.code ? ` (${error.code}${error.currentVersion !== undefined ? ` · 현재 버전 ${error.currentVersion}` : ''})` : '';
  notify(`${error?.message || '요청에 실패했습니다.'}${codeText}`);
  if (lastSnapshot?.state !== 'conflict') {
    lastSnapshot = { ...lastSnapshot, state: 'error' };
    updateStatus(lastSnapshot);
  }
}

function setActiveClient(nextClient, successMessage) {
  client = nextClient;
  pairCode = '';
  byId('pair-output').hidden = true;
  byId('offline-toggle').checked = false;
  updateStatus({ ...lastSnapshot, state: 'idle' });
  notify(successMessage);
  return refreshSnapshot();
}

async function createVault() {
  byId('create-button').disabled = true;
  try {
    const result = await startVault(transport);
    if (!result?.client) throw new Error('시연 공간 응답에서 client를 찾을 수 없습니다.');
    client = result.client;
    recoveryCode = String(result.recoveryCode || '');
    byId('recovery-code').textContent = recoveryCode || '복구 코드를 발급하지 않았습니다';
    byId('recovery-output').hidden = !(byId('show-recovery-toggle').checked && recoveryCode);
    byId('vault-id-line').hidden = true;
    notify('새 시연 공간을 만들었습니다. 복구 코드는 선택한 경우에만 표시됩니다.');
    await refreshSnapshot();
  } catch (error) {
    showError(error);
  } finally {
    byId('create-button').disabled = false;
  }
}

async function joinWithCode() {
  const code = byId('join-code').value.trim();
  if (!code) { notify('페어링 코드를 입력하세요.'); byId('join-code').focus(); return; }
  byId('join-button').disabled = true;
  try {
    const joined = await joinVault(transport, code);
    const nextClient = joined?.client || joined;
    if (!nextClient || typeof nextClient.snapshot !== 'function') throw new Error('참여 응답에서 client를 찾을 수 없습니다.');
    await setActiveClient(nextClient, '페어링 코드로 시연 공간에 참여했습니다.');
    byId('join-code').value = '';
  } catch (error) { showError(error); }
  finally { byId('join-button').disabled = false; }
}

async function recoverWithCode() {
  const code = byId('restore-code').value.trim();
  if (!code) { notify('복구 코드를 입력하세요.'); byId('restore-code').focus(); return; }
  byId('recover-button').disabled = true;
  try {
    const nextClient = await recoverVault(transport, code);
    if (!nextClient || typeof nextClient.snapshot !== 'function') throw new Error('복구 응답에서 client를 찾을 수 없습니다.');
    recoveryCode = '';
    byId('recovery-output').hidden = true;
    await setActiveClient(nextClient, '복구 코드로 시연 공간을 복구했습니다.');
    byId('restore-code').value = '';
  } catch (error) { showError(error); }
  finally { byId('recover-button').disabled = false; }
}

async function makePairingCode() {
  if (!client) return;
  byId('pair-button').disabled = true;
  try {
    pairCode = String(await client.pair(Number(byId('pair-ttl').value)) || '');
    byId('pair-code').textContent = pairCode || '코드를 받지 못했습니다';
    byId('pair-output').hidden = !pairCode;
    if (!pairCode) notify('페어링 코드를 만들지 못했습니다.');
  } catch (error) { showError(error); }
  finally { updateStatus(lastSnapshot); }
}

function setSelectedVideo(videoId) {
  selectedVideo = videoId;
  byId('active-video-name').textContent = videoLabels[videoId] || '합성 동영상';
  byId('active-video-id').textContent = videoId;
  document.querySelectorAll('.video-choice').forEach((button) => {
    const selected = button.dataset.videoId === videoId;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  void refreshPreviews();
}

function setSelectedKind(kind) {
  selectedKind = kind;
  document.querySelectorAll('.slot-button').forEach((button) => {
    const selected = button.dataset.kind === kind;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  void refreshPreviews();
}

function makeSyntheticPng(videoId, kind) {
  syntheticSequence += 1;
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 270;
  const context = canvas.getContext('2d');
  const palette = videoId === 'SYNTHETIC01'
    ? (kind === 'cover' ? ['#234f46', '#82c29b'] : ['#27785d', '#c3d878'])
    : (kind === 'cover' ? ['#344765', '#9bc4c0'] : ['#4d6e9b', '#e9be78']);
  const gradient = context.createLinearGradient(0, 0, 480, 270);
  gradient.addColorStop(0, palette[0]);
  gradient.addColorStop(1, palette[1]);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 480, 270);
  context.fillStyle = 'rgba(255,255,255,.14)';
  context.beginPath();
  context.arc(370, 74, 115, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = 'rgba(11,35,31,.28)';
  context.beginPath();
  context.moveTo(0, 220);
  context.quadraticCurveTo(115, 100, 242, 205);
  context.quadraticCurveTo(360, 110, 480, 194);
  context.lineTo(480, 270);
  context.lineTo(0, 270);
  context.fill();
  context.fillStyle = '#fff';
  context.font = '700 17px sans-serif';
  context.textAlign = 'left';
  context.fillText('SYNTHETIC · ' + (videoId.endsWith('01') ? '01' : '02'), 25, 42);
  context.font = '600 13px sans-serif';
  context.fillText(`${kind === 'thumb' ? 'THUMBNAIL' : 'COVER'} · SAMPLE ${String(syntheticSequence).padStart(2, '0')}`, 25, 66);
  context.beginPath();
  context.arc(240, 147, 27, 0, Math.PI * 2);
  context.fillStyle = 'rgba(255,255,255,.88)';
  context.fill();
  context.beginPath();
  context.moveTo(235, 134);
  context.lineTo(235, 160);
  context.lineTo(253, 147);
  context.closePath();
  context.fillStyle = palette[0];
  context.fill();
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) { reject(new Error('합성 PNG 생성에 실패했습니다.')); return; }
      try { resolve(new Uint8Array(await blob.arrayBuffer())); }
      catch (error) { reject(error); }
    }, 'image/png');
  });
}

async function queueSyntheticImage() {
  if (!client) return;
  byId('add-image-button').disabled = true;
  try {
    const bytes = await makeSyntheticPng(selectedVideo, selectedKind);
    await client.queueImage(selectedVideo, selectedKind, { bytes, mime: 'image/png' });
    localImages.set(slotKey(selectedVideo, selectedKind), { bytes, mime: 'image/png' });
    localTombstones.delete(slotKey(selectedVideo, selectedKind));
    await refreshSnapshot();
    notify('합성 PNG를 동기화 대기열에 추가했습니다.');
  } catch (error) { showError(error); }
  finally { updateStatus(lastSnapshot); }
}

async function queueAction(action) {
  if (!client) return;
  const key = slotKey(selectedVideo, selectedKind);
  try {
    await client.queueAction(selectedVideo, selectedKind, action);
    localImages.delete(key);
    localTombstones.add(key);
    await refreshSnapshot();
    notify(action === 'unlink' ? '슬롯 연결 해제를 대기열에 추가했습니다.' : '시연 항목 삭제 작업을 대기열에 추가했습니다.');
  } catch (error) { showError(error); }
}

async function doSync() {
  if (!client) return;
  byId('sync-button').disabled = true;
  try {
    await client.sync();
    await refreshSnapshot();
    const state = lastSnapshot?.state;
    if (state === 'synced' && pendingValue(lastSnapshot?.pending) === 0) {
      localTombstones.clear();
      await refreshPreviews();
    }
    notify(state === 'conflict' ? '충돌을 확인하고 유지할 버전을 선택하세요.' : state === 'offline' ? '오프라인 상태입니다. 연결 후 다시 시도하세요.' : '동기화 요청을 마쳤습니다.');
  } catch (error) {
    showError(error);
    await refreshSnapshot();
  } finally { byId('sync-button').disabled = !client; }
}

async function changeOnlineState(isOffline) {
  if (!client) return;
  try {
    await client.setOnline(!isOffline);
    await refreshSnapshot();
    notify(isOffline ? '오프라인 시뮬레이션을 켰습니다.' : '온라인 시뮬레이션으로 전환했습니다.');
  } catch (error) { showError(error); }
}

async function resolveConflict(videoId, kind, resolution) {
  if (!client || !videoLabels[videoId] || !kindLabels[kind]) return;
  try {
    await client.resolve(videoId, kind, resolution);
    await refreshSnapshot();
    notify(resolution === 'keep-local' ? '로컬 버전을 유지하도록 선택했습니다.' : '원격 버전을 유지하도록 선택했습니다.');
  } catch (error) { showError(error); }
}

byId('create-button').addEventListener('click', createVault);
byId('show-recovery-toggle').addEventListener('change', (event) => {
  byId('recovery-output').hidden = !(event.target.checked && recoveryCode);
});
byId('pair-button').addEventListener('click', makePairingCode);
byId('join-button').addEventListener('click', joinWithCode);
byId('recover-button').addEventListener('click', recoverWithCode);
byId('sync-button').addEventListener('click', doSync);
byId('offline-toggle').addEventListener('change', (event) => changeOnlineState(event.target.checked));
byId('add-image-button').addEventListener('click', queueSyntheticImage);
byId('unlink-button').addEventListener('click', () => queueAction('unlink'));
byId('delete-button').addEventListener('click', () => queueAction('delete'));
document.querySelectorAll('.video-choice').forEach((button) => button.addEventListener('click', () => setSelectedVideo(button.dataset.videoId)));
document.querySelectorAll('.slot-button').forEach((button) => button.addEventListener('click', () => setSelectedKind(button.dataset.kind)));
byId('conflict-list').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-resolve]');
  if (button) void resolveConflict(button.dataset.videoId, button.dataset.kind, button.dataset.resolve);
});

updateStatus(lastSnapshot);
renderQueue(lastSnapshot);
drawPlaceholder(byId('local-preview'), '로컬 이미지 없음');
drawPlaceholder(byId('remote-preview'), '동기화된 이미지 없음');
