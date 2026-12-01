import {keyFor, titleKey} from './design-archive-store.js';

export function matchCandidates(file, videos) {
  const stem = file.replace(/\.[^.]+$/, '').replace(/(?:[ _-]+)(?:썸네일|커버아트)\s*$/u, '').trim();
  const prefix = stem.match(/^\s*\[?(?:#|no\.?\s*)?(\d{1,4})(?:\s*번|\s*\]|[.\s_-]|$)/i);
  const title = titleKey(prefix ? stem.slice(prefix[0].length).replace(/^[\s._-]+/, '') : stem);
  const number = prefix && Number(prefix[1]);
  const exact = videos.filter(v => titleKey(v.title) === title);
  const numbered = number ? videos.filter(v => v.number === number) : [];
  const found = new Map();
  for (const v of exact) found.set(v.id, {v, rank: numbered.includes(v) ? 'both' : 'exact', reason: numbered.includes(v) ? '파일명 제목·번호 일치' : '파일명 제목 일치'});
  for (const v of numbered) if (!found.has(v.id)) found.set(v.id, {v, rank:'number', reason:'파일명 번호 후보'});
  if (!found.size && title.length >= 4) for (const v of videos) {
    const t = titleKey(v.title);
    if (t.startsWith(title+'(') || t.startsWith(title+' (') || title.startsWith(t+'(') || title.startsWith(t+' (')) found.set(v.id,{v,rank:'similar',reason:'유사 제목 후보'});
  }
  return [...found.values()];
}

export function reviewRows(assets, videos, links = new Map()) {
  const linked = new Set([...links.values()].map(l => l.assetId));
  const groups = new Map(), rows = [], slots = new Map();
  for (const asset of assets) {
    if (!['thumb','cover'].includes(asset.kind) || linked.has(asset.id)) continue;
    const candidates = matchCandidates(asset.name,videos);
    const best = candidates.length === 1 ? candidates[0] : null;
    const group = best ? `video:${best.v.id}` : `file:${asset.id}`;
    if (!groups.has(group)) {
      const row = {id:group, video:best?.v, files:[]}; groups.set(group,row); rows.push(row);
    }
    const file = {asset,candidates,best,eligible:false}; groups.get(group).files.push(file);
    if (best) {
      const k = keyFor(best.v.id,asset.kind);
      slots.set(k,(slots.get(k)||0)+1);
    } else for (const c of candidates) {
      const k = keyFor(c.v.id,asset.kind);
      slots.set(k,(slots.get(k)||0)+1);
    }
  }
  const order = new Map(videos.map((v,i) => [v.id,i]));
  for (const row of rows) for (const file of row.files) if (file.best) {
    const key = keyFor(file.best.v.id,file.asset.kind);
    file.eligible = ['both','exact'].includes(file.best.rank) && slots.get(key) === 1 && !links.has(key);
  }
  rows.sort((a,b) => (order.get(a.video?.id)??Infinity)-(order.get(b.video?.id)??Infinity) || a.files[0].asset.name.localeCompare(b.files[0].asset.name,'ko'));
  return rows;
}

export const fileConfidence = file => file.eligible ? '제목 일치 · 선택 가능' : file.candidates.length > 1 ? '복수 후보 · 직접 확인' : !file.best ? '수동 검색 필요' : file.best.rank === 'similar' ? '유사 제목 · 직접 확인' : file.best.rank === 'number' ? '번호 후보 · 직접 확인' : '중복 또는 기존 연결 · 직접 확인';

export function reviewCsv(rows) {
  const escape = input => { const s=String(input??''); return '"'+(/^\s*[=+@-]/.test(s)?"'":"")+s.replaceAll('"','""')+'"'; };
  const head = ['영상 번호','곡 제목','영상 ID','썸네일 파일명','커버아트 파일명','매칭 근거','확실성','연결 상태'];
  const values = rows.map(row => {
    const byKind = kind => row.files.filter(f=>f.asset.kind===kind).map(f=>f.asset.name).join(' | ');
    const getOptions = prop => row.files.flatMap(f=>f.candidates.map(c=>c.v[prop])).filter(v=>v!==null&&v!==undefined).join(' | ');
    return [row.video?.number ?? getOptions('number'),row.video?.title ?? getOptions('title'),row.video?.id ?? getOptions('id'),byKind('thumb'),byKind('cover'),row.files.flatMap(f=>f.candidates.map(c=>c.reason)).filter((s,i,a)=>a.indexOf(s)===i).join(' | ')||'확인된 후보 없음',row.files.map(fileConfidence).filter((s,i,a)=>a.indexOf(s)===i).join(' | '),'미연결'];
  });
  return '\ufeff'+[head,...values].map(line=>line.map(escape).join(',')).join('\r\n');
}
