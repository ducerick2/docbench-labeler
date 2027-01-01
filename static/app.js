'use strict';
// docbench-labeler front end. Data model of a block:
//   {cls, quad:[x0,y0,..,x3,y3] normalised 0..1 in the RAW image frame, vertices TL,TR,BR,BL in reading direction,
//    content, pending:bool, origin, content_origin, ...extra fields carried through}
// The page is shown upright: "up-space" = raw pixels rotated by the page orientation L (content was rotated L deg clockwise).
const $ = s => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const DEFAULT_CLASSES = ['text', 'title', 'list', 'table', 'chart', 'diagram', 'image', 'formula', 'caption', 'header', 'footer',
  'page_number', 'footnote', 'code', 'stamp', 'signature', 'logo', 'barcode', 'qrcode'];
const MARKER = new Set(['stamp', 'signature', 'logo', 'barcode', 'qrcode']);
const TABLEISH = new Set(['table', 'chart']);
const COLORS = {text: '#2f6fde', title: '#7a3fd1', list: '#1f9d6b', table: '#0f8b8d', chart: '#4c9a2a', diagram: '#8a6d1f', image: '#9c5d2e',
  formula: '#b8326b', caption: '#5f7a99', header: '#6b7280', footer: '#6b7280', page_number: '#374151', footnote: '#8a8f98', code: '#3d5a80',
  stamp: '#d9480f', signature: '#c92a2a', logo: '#e67700', barcode: '#6d4c41', qrcode: '#6d4c41'};
const STATUS_VI = {todo: 'Chưa làm', doing: 'Đang làm', done: 'Xong', skip: 'Bỏ qua'};

const S = {
  quadFree: localStorage.getItem('dbl.quadFree') === '1',
  user: localStorage.getItem('dbl.user') || '', set: '', sets: {}, classes: DEFAULT_CLASSES, pages: [], pageId: null,
  page: null, W: 1, H: 1, L: 0, blocks: [], status: 'todo', note: '', rev: 0, sel: -1, mode: 'select',
  undo: [], redo: [], dirty: false, saveTimer: null, saving: null, view: {s: 1, tx: 0, ty: 0}, order: null,
  t: null, tsel: null, lastCls: 'text', typing: false, space: false, img: null,
};

// ---------- geometry ----------
const affine = () => ({0: [1, 0, 0, 1, 0, 0], 90: [0, -1, 1, 0, 0, S.W], 180: [-1, 0, 0, -1, S.W, S.H], 270: [0, 1, -1, 0, S.H, 0]}[S.L]);
const UW = () => (S.L % 180 ? S.H : S.W), UH = () => (S.L % 180 ? S.W : S.H);
function toUp([x, y]) { const [a, b, c, d, e, f] = affine(); return [a * x + c * y + e, b * x + d * y + f]; }
function fromUp([u, v]) {
  if (S.L === 90) return [S.W - v, u];
  if (S.L === 180) return [S.W - u, S.H - v];
  if (S.L === 270) return [v, S.H - u];
  return [u, v];
}
const qpts = q => [0, 1, 2, 3].map(i => [q[2 * i] * S.W, q[2 * i + 1] * S.H]);
const upPts = q => qpts(q).map(toUp);
function quadFromUp(P) {
  const q = [];
  for (const p of P) { const [x, y] = fromUp(p); q.push(+(x / S.W).toFixed(5), +(y / S.H).toFixed(5)); }
  return q.map(v => Math.min(1, Math.max(0, v)));
}
const bbox = P => [Math.min(...P.map(p => p[0])), Math.min(...P.map(p => p[1])), Math.max(...P.map(p => p[0])), Math.max(...P.map(p => p[1]))];
function isRect(P) {     // axis-aligned in up-space (small tolerance)
  const t = 0.02 * Math.max(bbox(P)[2] - bbox(P)[0], bbox(P)[3] - bbox(P)[1], 1);
  return Math.abs(P[0][1] - P[1][1]) < t && Math.abs(P[3][1] - P[2][1]) < t && Math.abs(P[0][0] - P[3][0]) < t && Math.abs(P[1][0] - P[2][0]) < t;
}
const rectPts = ([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

// ---------- api ----------
async function api(path, body) {
  const r = await fetch(path, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || r.statusText); e.status = r.status; e.data = j; throw e; }
  return j;
}

// ---------- undo ----------
function snap() { return JSON.stringify({blocks: S.blocks, sel: S.sel}); }
function pushUndo() { S.undo.push(snap()); if (S.undo.length > 200) S.undo.shift(); S.redo = []; }
function restore(s) { const o = JSON.parse(s); S.blocks = o.blocks; S.sel = Math.min(o.sel, S.blocks.length - 1); changed(true); }
function undo() { if (!S.undo.length) return; S.redo.push(snap()); restore(S.undo.pop()); }
function redo() { if (!S.redo.length) return; S.undo.push(snap()); restore(S.redo.pop()); }

// ---------- change / save ----------
function changed(structural = true) {
  S.dirty = true;
  if (S.status === 'todo') { S.status = 'doing'; renderStatus(); }
  setSave('Chưa lưu', 'dirty');
  clearTimeout(S.saveTimer); S.saveTimer = setTimeout(save, 4000);
  renderStage();
  if (structural) renderList(); else updateCounts();
  renderTable();
}
function setSave(t, cls = '') { const e = $('#saveState'); e.textContent = t; e.className = cls; }
async function save(force = false) {
  clearTimeout(S.saveTimer);
  if (!S.pageId || (!S.dirty && !force)) return true;
  if (S.saving) await S.saving;
  const pid = S.pageId, body = {user: S.user, status: S.status, note: S.note, blocks: S.blocks, base_rev: S.rev, force: force === 'overwrite'};
  setSave('Đang lưu…');
  S.saving = api(`/api/page/${pid}/save`, body).then(r => {
    if (pid === S.pageId) { S.rev = r.rev; S.dirty = false; setSave('Đã lưu ' + r.updated.slice(11, 16)); }
    const m = S.pages.find(p => p.id === pid);
    if (m) { Object.assign(m, {status: body.status, rev: r.rev, user: S.user, n_blocks: body.blocks.length, n_pending: body.blocks.filter(b => b.pending).length}); renderPageList(); renderProgress(); }
    return true;
  }).catch(e => {
    if (e.status === 409) banner(`Trang này vừa được ${e.data.user || 'người khác'} lưu (bản ${e.data.rev}).`,
      [['Tải bản mới', () => loadPage(pid, true)], ['Ghi đè bằng bản của tôi', () => save('overwrite')]]);
    setSave('Lỗi lưu: ' + e.message, 'err'); return false;
  }).finally(() => { S.saving = null; });
  return S.saving;
}
function banner(msg, actions = []) {
  const b = $('#banner'); b.innerHTML = ''; b.append(msg);
  for (const [t, f] of actions) { const x = document.createElement('button'); x.textContent = t; x.onclick = () => { b.hidden = true; f(); }; b.append(x); }
  const c = document.createElement('button'); c.className = 'ghost'; c.textContent = '×'; c.title = 'Đóng'; c.onclick = () => (b.hidden = true); b.append(c);
  b.hidden = false;
}

// ---------- pages ----------
async function loadSets() {
  const r = await api('/api/sets'); S.sets = r.sets; if (r.classes) S.classes = r.classes;
  if (r.title) document.title = r.title;
  const sel = $('#setSel'); sel.innerHTML = '';
  for (const s of Object.keys(S.sets)) { const o = document.createElement('option'); o.value = s; o.textContent = `${s} (${S.sets[s].total})`; sel.append(o); }
}
async function loadSet(s, pageId) {
  S.set = s; $('#setSel').value = s;
  S.pages = (await api('/api/pages?set=' + encodeURIComponent(s))).pages;
  $('#exportLink').href = '/api/export?set=' + encodeURIComponent(s);
  renderPageList(); renderProgress();
  const first = pageId && S.pages.find(p => p.id === pageId) ? pageId : (S.pages.find(p => p.status === 'todo' || p.status === 'doing') || S.pages[0] || {}).id;
  if (first) await loadPage(first);
}
async function loadPage(pid, discard = false) {
  if (!discard && !(await save())) return;
  const r = await api('/api/page/' + pid);
  Object.assign(S, {pageId: pid, page: r.page, W: r.page.width, H: r.page.height, L: r.page.orientation || 0, sel: -1, undo: [], redo: [], dirty: false, order: null, tsel: null});
  const lab = r.label;
  S.blocks = lab ? lab.blocks : pseudoBlocks();
  S.status = lab ? lab.status : 'todo'; S.note = lab ? lab.note || '' : ''; S.rev = lab ? lab.rev : 0;
  setSave(lab ? `Bản ${lab.rev} · ${lab.user || ''} · ${lab.updated.slice(5, 16).replace('T', ' ')}` : 'Nhãn giả từ pipeline, chưa sửa');
  location.hash = `${S.set}/${pid}`;
  $('#banner').hidden = true; $('#orderBar').hidden = true;
  const ob = (await api(`/api/page/${pid}/open`, {user: S.user})).open_by || r.open_by;
  if (ob && ob !== S.user) banner(`${ob} đang mở trang này. Sửa cùng lúc sẽ bị báo trùng khi lưu.`);
  S.img = new Image(); S.img.src = '/img/' + pid; S.img.onload = () => renderTable();
  $('#img').setAttribute('href', '/img/' + pid);
  $('#img').setAttribute('width', S.W); $('#img').setAttribute('height', S.H);
  $('#rot').setAttribute('transform', `matrix(${affine().join(',')})`);
  const i = S.pages.findIndex(p => p.id === pid);
  $('#pageName').textContent = `${pid}  ·  ${i + 1}/${S.pages.length}`;
  $('#note').value = S.note;
  renderStatus(); renderMeta(); fit(); renderList(); renderPageList(); renderTable(); setMode('select');
}
function pseudoBlocks() {
  return S.page.blocks.map((b, i) => {
    const o = {cls: b.cls, quad: b.quad.slice(), content: b.content || '', pending: !!(b.pending && b.pending.length),
      origin: b.origin || 'pipeline', content_origin: b.content_origin || 'pipeline', src: i};
    for (const k of ['agree', 'quad_uncertain', 'quad_extended', 'svtr_vote', 'gemini_vote']) if (b[k] !== undefined) o[k] = b[k];
    return o;
  });
}
const step = d => { const i = S.pages.findIndex(p => p.id === S.pageId) + d; if (i >= 0 && i < S.pages.length) loadPage(S.pages[i].id); };

// ---------- rendering: stage ----------
function el(tag, attrs, parent) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.append(e); return e; }
const ptsAttr = P => P.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
function applyView() { const v = S.view; $('#view').setAttribute('transform', `translate(${v.tx},${v.ty}) scale(${v.s})`); }
const toolsH = () => $('#tools').getBoundingClientRect().height + 16;   // the toolbar wraps when the image area is narrow
function fit() {
  const r = $('#stage').getBoundingClientRect(), top = toolsH(), pad = 16;
  const s = Math.min((r.width - 2 * pad) / UW(), (r.height - top - pad) / UH());
  S.view = {s, tx: (r.width - UW() * s) / 2, ty: top + (r.height - top - pad - UH() * s) / 2};
  applyView(); renderStage();
}
function renderStage() {
  const gB = $('#layBlocks'), gH = $('#layHandles'), gW = $('#layWords'), gR = $('#layRef');
  gB.innerHTML = ''; gH.innerHTML = ''; gW.innerHTML = ''; gR.innerHTML = '';
  const k = 1 / S.view.s, showRO = $('#optRO').checked;
  if ($('#optRef').checked && S.page.ref) for (const r of S.page.ref) {
    const P = upPts(r.quad); el('polygon', {class: 'ref', points: ptsAttr(P)}, gR);
    const t = el('text', {class: 'reftxt', x: P[1][0] - 4 * k, y: P[1][1] + 14 * k, 'font-size': 13 * k, 'text-anchor': 'end'}, gR); t.textContent = `${r.order + 1} ${r.cls}`;
  }
  if ($('#optWords').checked) for (const w of allWords()) {
    const p = el('polygon', {class: 'word' + (w.hw ? ' hw' : ''), points: ptsAttr(upPts(w.quad))}, gW);
    if (w.text) el('title', {}, p).textContent = w.text;
  }
  const ord = S.order ? new Map(S.order.map((b, i) => [b, i])) : null;
  S.blocks.forEach((b, i) => {
    const P = upPts(b.quad), c = COLORS[b.cls] || '#888';
    const pg = el('polygon', {class: 'blk' + (b.pending ? ' pending' : '') + (i === S.sel ? ' sel' : '') + (ord && !ord.has(i) && S.order.length ? ' dim' : ''),
      points: ptsAttr(P), fill: c, stroke: c, 'data-i': i}, gB);
    el('title', {}, pg).textContent = `${i + 1}. ${b.cls}${b.pending ? ' (chưa chắc)' : ''}\n${(b.content || '').slice(0, 200)}`;
    if (showRO || ord) {
      const n = ord ? (ord.has(i) ? ord.get(i) + 1 : '') : i + 1;
      if (n !== '') {
        const g = el('g', {class: 'ro' + (ord ? ' done' : ''), transform: `translate(${P[0][0] - 13 * k},${P[0][1] + 2 * k})`}, gB);   // left of the first line, not over it
        el('circle', {r: 11 * k, fill: c}, g);
        const t = el('text', {'font-size': 12 * k}, g); t.textContent = n;
      }
    }
  });
  if (S.sel >= 0 && S.mode === 'select' && S.blocks[S.sel]) {
    const P = upPts(S.blocks[S.sel].quad), r = 5 * k;
    for (let j = 0; j < 4; j++) {            // side handles only where the side is long enough on screen
      const a = P[j], b = P[(j + 1) % 4];
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) * S.view.s < 36) continue;
      el('rect', {class: 'handle', x: (a[0] + b[0]) / 2 - r, y: (a[1] + b[1]) / 2 - r, width: 2 * r, height: 2 * r, 'data-h': 'e' + j}, gH);
    }
    const free = S.quadFree || !isRect(P), c = [P.reduce((a, q) => a + q[0], 0) / 4, P.reduce((a, q) => a + q[1], 0) / 4];
    P.forEach((p, j) => {
      el('circle', {class: 'handle' + (free ? ' free' : ''), cx: p[0], cy: p[1], r: r * 1.2, 'data-h': 'v' + j}, gH);
      // vertex number 1-4 (TL, TR, BR, BL in reading direction), placed outside the box
      let dx = p[0] - c[0], dy = p[1] - c[1]; const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
      const x = p[0] + dx * 13 * k, y = p[1] + dy * 13 * k;
      el('circle', {class: 'vno-bg', cx: x, cy: y, r: 7 * k}, gH);
      const t = el('text', {class: 'vno', x, y, 'font-size': 10 * k}, gH); t.textContent = j + 1;
    });
    // rotation handle: outside the middle of the first edge (1 -> 2)
    const m = [(P[0][0] + P[1][0]) / 2, (P[0][1] + P[1][1]) / 2];
    let nx = m[0] - c[0], ny = m[1] - c[1]; const nn = Math.hypot(nx, ny) || 1; nx /= nn; ny /= nn;
    const hx = m[0] + nx * 26 * k, hy = m[1] + ny * 26 * k;
    el('line', {class: 'rotline', x1: m[0], y1: m[1], x2: hx, y2: hy}, gH);
    el('circle', {class: 'handle rot', cx: hx, cy: hy, r: r * 1.3, 'data-h': 'r0'}, gH).appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'title')).textContent = 'Kéo để xoay khung (Shift: bước 15°)';
  }
  updateQuadBox();
  $('#nBlocks').textContent = S.blocks.length;
}
function allWords() {
  const out = [];
  for (const b of S.page.blocks) for (const w of b.words || []) out.push(w);
  for (const w of S.page.orphan_words || []) out.push(w);
  return out;
}

// ---------- stage interaction ----------
const stage = $('#stage');
let drag = null;
function upPoint(e) {
  const pt = stage.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const p = pt.matrixTransform($('#view').getScreenCTM().inverse()); return [p.x, p.y];
}
stage.addEventListener('wheel', e => {
  e.preventDefault();
  const r = stage.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, v = S.view;
  const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), s = Math.min(40, Math.max(0.05, v.s * f));
  v.tx = mx - (mx - v.tx) * s / v.s; v.ty = my - (my - v.ty) * s / v.s; v.s = s; applyView();
  cancelAnimationFrame(S.raf); S.raf = requestAnimationFrame(renderStage);
}, {passive: false});
stage.addEventListener('pointerdown', e => {
  stage.focus(); const t = e.target, p = upPoint(e);
  if (e.button === 1 || S.space || (e.button === 0 && S.mode === 'select' && !t.dataset.i && !t.dataset.h)) {
    drag = {kind: 'pan', x: e.clientX, y: e.clientY, tx: S.view.tx, ty: S.view.ty}; stage.classList.add('panning');
    if (S.mode === 'select' && !S.space && e.button === 0) { S.sel = -1; renderStage(); markCard(); }
  } else if (e.button !== 0) return;
  else if (S.mode === 'draw') drag = {kind: 'draw', p0: p, p1: p};
  else if (S.mode === 'order') {
    if (t.dataset.i !== undefined) { const i = +t.dataset.i; if (!S.order.includes(i)) S.order.push(i); $('#orderN').textContent = S.order.length; renderStage(); }
    return;
  } else if (t.dataset.h) {
    drag = {kind: 'handle', h: t.dataset.h, start: p, P0: upPts(S.blocks[S.sel].quad), snapped: false};
  } else if (t.dataset.i !== undefined) {
    const i = +t.dataset.i;
    if (i !== S.sel) { select(i, false); return; }
    drag = {kind: 'move', start: p, P0: upPts(S.blocks[i].quad), snapped: false};
  }
  if (drag) stage.setPointerCapture(e.pointerId);
});
stage.addEventListener('pointermove', e => {
  if (!drag) return;
  if (drag.kind === 'pan') { S.view.tx = drag.tx + e.clientX - drag.x; S.view.ty = drag.ty + e.clientY - drag.y; applyView(); return; }
  const p = upPoint(e);
  if (drag.kind === 'draw') {
    drag.p1 = p; const g = $('#layDraft'); g.innerHTML = '';
    el('polygon', {class: 'draft', points: ptsAttr(rectPts(bbox([drag.p0, drag.p1])))}, g); return;
  }
  const dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
  if (!drag.snapped) { if (Math.hypot(dx, dy) * S.view.s < 3) return; pushUndo(); drag.snapped = true; }
  const P0 = drag.P0; let P;
  if (drag.kind === 'move') P = P0.map(q => [q[0] + dx, q[1] + dy]);
  else {
    const kind = drag.h[0], j = +drag.h[1], rect = !S.quadFree && !e.shiftKey && !e.altKey && isRect(P0);
    if (kind === 'r') {
      const c = [P0.reduce((a, q) => a + q[0], 0) / 4, P0.reduce((a, q) => a + q[1], 0) / 4];
      let ang = Math.atan2(p[1] - c[1], p[0] - c[0]) - Math.atan2(drag.start[1] - c[1], drag.start[0] - c[0]);
      if (e.shiftKey) ang = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
      const co = Math.cos(ang), si = Math.sin(ang);
      P = P0.map(q => [c[0] + (q[0] - c[0]) * co - (q[1] - c[1]) * si, c[1] + (q[0] - c[0]) * si + (q[1] - c[1]) * co]);
    } else if (rect) {
      let [x0, y0, x1, y1] = bbox(P0);
      if (kind === 'v') {
        const opp = P0[(j + 2) % 4], np = [P0[j][0] + dx, P0[j][1] + dy];
        [x0, y0, x1, y1] = bbox([opp, np]);
      } else if (j === 0) y0 = Math.min(y0 + dy, y1 - 2); else if (j === 1) x1 = Math.max(x1 + dx, x0 + 2);
      else if (j === 2) y1 = Math.max(y1 + dy, y0 + 2); else x0 = Math.min(x0 + dx, x1 - 2);
      P = rectPts([x0, y0, x1, y1]);
    } else {
      P = P0.map(q => q.slice());
      if (kind === 'v') { P[j] = [P0[j][0] + dx, P0[j][1] + dy]; }
      else { for (const m of [j, (j + 1) % 4]) P[m] = [P0[m][0] + dx, P0[m][1] + dy]; }
    }
  }
  const b = S.blocks[S.sel]; b.quad = quadFromUp(P); b.origin = 'human'; renderStage();
});
stage.addEventListener('pointerup', e => {
  if (!drag) return; const d = drag; drag = null; stage.classList.remove('panning');
  if (d.kind === 'draw') {
    $('#layDraft').innerHTML = '';
    const bb = bbox([d.p0, d.p1]);
    if ((bb[2] - bb[0]) * S.view.s < 6 || (bb[3] - bb[1]) * S.view.s < 6) return;
    pushUndo();
    const at = S.sel >= 0 ? S.sel + 1 : S.blocks.length;
    S.blocks.splice(at, 0, {cls: S.lastCls, quad: quadFromUp(rectPts(bb)), content: '', pending: false, origin: 'human', content_origin: 'human'});
    S.sel = at; changed(true); setMode('select'); focusContent();
    if (!localStorage.getItem('dbl.quadHint')) {
      localStorage.setItem('dbl.quadHint', '1');
      banner('Chỉnh khung: kéo các góc 1–4; bật "◇ 4 góc tự do" (Q) hoặc giữ Shift khi kéo để kéo riêng từng góc; núm tròn xanh để xoay; ô "Khung 4 góc" trong thẻ block để gõ 8 toạ độ.',
             [['Đã hiểu', () => {}]]);
    }
  } else if (d.snapped) changed(false);
});

function select(i, scrollStage = true) {
  S.sel = i; renderStage(); markCard(true);
  if (scrollStage && i >= 0) ensureVisible(i);
  if (!$('#tab-table').hidden) renderTable();
}
function ensureVisible(i) {
  const r = stage.getBoundingClientRect(), [x0, y0, x1, y1] = bbox(upPts(S.blocks[i].quad)), v = S.view;
  const sx0 = x0 * v.s + v.tx, sx1 = x1 * v.s + v.tx, sy0 = y0 * v.s + v.ty, sy1 = y1 * v.s + v.ty;
  const top = toolsH();
  if (sx0 < 0 || sx1 > r.width || sy0 < top || sy1 > r.height) {
    v.tx = r.width / 2 - (x0 + x1) / 2 * v.s; v.ty = (r.height + top) / 2 - (y0 + y1) / 2 * v.s; applyView(); renderStage();
  }
}
function setMode(m) {
  if (S.mode === 'order' && m !== 'order') S.order = null;
  S.mode = m; stage.className.baseVal = 'mode-' + m;
  document.querySelectorAll('#tools [data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === m));
  if (m === 'order') { S.order = []; $('#orderN').textContent = 0; $('#orderBar').hidden = false; } else $('#orderBar').hidden = true;
  renderStage();
}
function finishOrder() {
  if (!S.order || !S.order.length) { setMode('select'); return; }
  pushUndo();
  const picked = S.order.map(i => S.blocks[i]), rest = S.blocks.filter((_, i) => !S.order.includes(i));
  S.blocks = picked.concat(rest); S.sel = -1; S.order = null; setMode('select'); changed(true);
}

// ---------- rendering: block list ----------
function renderList() {
  const ol = $('#blockList'); ol.innerHTML = '';
  S.blocks.forEach((b, i) => ol.append(card(b, i)));
  updateCounts(); markCard();
}
function updateCounts() {
  const n = S.blocks.filter(b => b.pending).length;
  $('#pendInfo').textContent = n ? `${n} block chưa chắc` : 'Không còn block chưa chắc';
  $('#nBlocks').textContent = S.blocks.length;
  $('#btnUseRef').hidden = !(S.page && S.page.ref && S.page.ref.length);
}
function card(b, i) {
  const li = document.createElement('li'); li.className = 'card'; li.dataset.i = i; li.style.setProperty('--c', COLORS[b.cls] || '#888');
  const row = document.createElement('div'); row.className = 'row';
  const grip = document.createElement('span'); grip.className = 'grip'; grip.textContent = '⠿'; grip.title = 'Kéo để đổi thứ tự đọc';
  const no = document.createElement('span'); no.className = 'no'; no.textContent = i + 1;
  const sel = document.createElement('select'); sel.title = 'Lớp';
  for (const c of S.classes) { const o = document.createElement('option'); o.value = o.textContent = c; sel.append(o); }
  sel.value = b.cls;
  sel.onchange = () => {
    pushUndo(); b.cls = sel.value; S.lastCls = b.cls; b.cls_origin = 'human';
    if (MARKER.has(b.cls)) b.content = '';
    if (TABLEISH.has(b.cls) && !/^\s*<table/i.test(b.content)) b.content_origin = b.content_origin || 'human';
    changed(true);
  };
  const flag = document.createElement('label'); flag.className = 'flag'; flag.title = 'Block chưa chắc chắn (cần xem lại)';
  const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!b.pending;
  cb.onchange = () => { pushUndo(); b.pending = cb.checked; changed(false); };
  const fs = document.createElement('span'); fs.textContent = 'Chưa chắc'; flag.append(cb, fs);
  const og = document.createElement('span'); og.className = 'origin';
  const human = b.content_origin === 'human' || b.origin === 'human' || b.cls_origin === 'human';
  og.textContent = human ? 'đã sửa' : (b.origin || '').startsWith('human') ? 'người gán' : 'nhãn giả';
  og.title = `origin: ${b.origin || ''}\ncontent: ${b.content_origin || ''}` + (b.agree !== undefined ? `\nagree: ${b.agree}` : '') +
    (b.quad_uncertain ? '\nbox chưa chắc (quad_uncertain)' : '') + (b.svtr_vote ? '\nSVTRv2 xác nhận' : '') + (b.gemini_vote ? '\nGemini xác nhận' : '');
  const acts = document.createElement('span'); acts.className = 'acts';
  for (const [txt, tip, fn] of [['↑', 'Lên trước (Alt+↑)', () => moveBlock(i, -1)], ['↓', 'Xuống sau (Alt+↓)', () => moveBlock(i, 1)], ['✕', 'Xóa block (Delete)', () => delBlock(i)]]) {
    const x = document.createElement('button'); x.textContent = txt; x.title = tip; x.onclick = ev => { ev.stopPropagation(); fn(); }; acts.append(x);
  }
  row.append(grip, no, sel, flag, og, acts);
  const ta = document.createElement('textarea'); ta.value = b.content || ''; ta.rows = Math.min(8, Math.max(1, (b.content || '').split('\n').length));
  ta.spellcheck = false;
  if (MARKER.has(b.cls)) { ta.disabled = true; ta.placeholder = 'Lớp đánh dấu: nội dung luôn để trống'; }
  ta.addEventListener('focus', () => { if (S.sel !== i) select(i); });
  ta.addEventListener('input', () => {
    if (!S.typing) { pushUndo(); S.typing = true; }
    b.content = ta.value; b.content_origin = 'human'; og.textContent = 'đã sửa'; changed(false);
  });
  ta.addEventListener('blur', () => { S.typing = false; });
  li.append(row, ta);
  if (TABLEISH.has(b.cls)) {
    const tb = document.createElement('button'); tb.className = 'tableBtn'; tb.textContent = 'Sửa bảng'; tb.onclick = () => { select(i); showTab('table'); };
    li.append(tb);
  }
  li.addEventListener('pointerdown', ev => { if (ev.target === li || ev.target === row || ev.target === no) select(i); });
  grip.addEventListener('pointerdown', ev => startCardDrag(ev, li, i));
  return li;
}
function markCard(scroll = false) {
  document.querySelectorAll('#blockList .card').forEach(c => c.classList.toggle('sel', +c.dataset.i === S.sel));
  attachQuadBox();
  if (scroll && S.sel >= 0) { const c = document.querySelector(`#blockList .card[data-i="${S.sel}"]`); if (c) c.scrollIntoView({block: 'nearest'}); }
}
function focusContent() { const c = document.querySelector(`#blockList .card[data-i="${S.sel}"] textarea`); if (c && !c.disabled) c.focus(); }
function moveBlock(i, d) {
  const j = i + d; if (j < 0 || j >= S.blocks.length) return;
  pushUndo(); const [b] = S.blocks.splice(i, 1); S.blocks.splice(j, 0, b); S.sel = j; changed(true); markCard(true);
}
function delBlock(i) { pushUndo(); S.blocks.splice(i, 1); S.sel = Math.min(i, S.blocks.length - 1); changed(true); }
// drag & drop with pointer capture (HTML5 DnD is unreliable in some browsers)
function startCardDrag(ev, li, i) {
  ev.preventDefault(); li.setPointerCapture(ev.pointerId); li.classList.add('dragging');
  let target = null, after = false;
  const cards = [...document.querySelectorAll('#blockList .card')];
  const move = e => {
    cards.forEach(c => c.classList.remove('dropBefore', 'dropAfter')); target = null;
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      if (e.clientY >= r.top && e.clientY <= r.bottom) { target = +c.dataset.i; after = e.clientY > r.top + r.height / 2; c.classList.add(after ? 'dropAfter' : 'dropBefore'); break; }
    }
    const wrap = $('#tab-blocks'), wr = wrap.getBoundingClientRect();
    if (e.clientY < wr.top + 40) wrap.scrollTop -= 12; else if (e.clientY > wr.bottom - 40) wrap.scrollTop += 12;
  };
  const up = () => {
    li.removeEventListener('pointermove', move); li.removeEventListener('pointerup', up); li.classList.remove('dragging');
    cards.forEach(c => c.classList.remove('dropBefore', 'dropAfter'));
    if (target === null || target === i) return;
    let to = target + (after ? 1 : 0); if (to > i) to--;
    if (to === i) return;
    pushUndo(); const [b] = S.blocks.splice(i, 1); S.blocks.splice(to, 0, b); S.sel = to; changed(true); markCard(true);
  };
  li.addEventListener('pointermove', move); li.addEventListener('pointerup', up);
}

// ---------- quad (4 corners = 8 numbers) ----------
// The quad is stored normalised in the RAW image frame (TL, TR, BR, BL in reading direction). The editor shows pixel
// coordinates in the frame drawn on screen (upright), i.e. what the labeller sees; quadFromUp converts back.
function setQuadFree(v) {
  S.quadFree = v; localStorage.setItem('dbl.quadFree', v ? '1' : '0');
  document.querySelectorAll('#quadSeg button').forEach(b => b.setAttribute('aria-checked', String((b.dataset.q === 'free') === v)));
  renderStage();
}
function attachQuadBox() {
  document.querySelectorAll('#blockList .quadBox').forEach(x => x.remove());
  const li = S.sel >= 0 ? document.querySelector(`#blockList .card[data-i="${S.sel}"]`) : null;
  if (!li || !S.blocks[S.sel]) return;
  const box = document.createElement('div'); box.className = 'quadBox';
  const head = document.createElement('div'); head.className = 'qhead';
  head.innerHTML = '<b>Khung 4 góc</b><span class="muted">px theo ảnh đang hiển thị · góc 1 = đầu dòng chữ</span>';
  const grid = document.createElement('div'); grid.className = 'qgrid';
  const names = ['1 (trên-trái)', '2 (trên-phải)', '3 (dưới-phải)', '4 (dưới-trái)'];
  for (let j = 0; j < 4; j++) {
    const lab = document.createElement('span'); lab.textContent = names[j]; grid.append(lab);
    for (const ax of [0, 1]) {
      const inp = document.createElement('input'); inp.type = 'number'; inp.step = '1'; inp.dataset.j = j; inp.dataset.ax = ax;
      inp.title = `${ax ? 'y' : 'x'} góc ${j + 1}`;
      inp.addEventListener('change', () => {
        const v = parseFloat(inp.value); if (!Number.isFinite(v)) return updateQuadBox();
        const b = S.blocks[S.sel]; pushUndo();
        const P = upPts(b.quad); P[j][ax] = Math.min(ax ? UH() : UW(), Math.max(0, v));
        b.quad = quadFromUp(P); b.origin = 'human'; renderStage(); changed(false);
      });
      grid.append(inp);
    }
  }
  const acts = document.createElement('div'); acts.className = 'qacts';
  const op = (txt, tip, f) => { const x = document.createElement('button'); x.textContent = txt; x.title = tip;
    x.onclick = ev => { ev.stopPropagation(); const b = S.blocks[S.sel]; pushUndo(); b.quad = quadFromUp(f(upPts(b.quad))); b.origin = 'human'; renderStage(); changed(false); };
    acts.append(x); };
  op('▭ Về chữ nhật bao', 'Thay bằng hình chữ nhật thẳng bao quanh 4 góc', P => rectPts(bbox(P)));
  op('↻ Đổi góc đầu', 'Góc 1 chuyển sang góc kế tiếp (dùng khi chữ xoay 90°/180°: góc 1 phải là đầu dòng chữ)', P => [P[1], P[2], P[3], P[0]]);
  op('⇆ Lật trái-phải', 'Đổi thứ tự 1↔2, 4↔3', P => [P[1], P[0], P[3], P[2]]);
  box.append(head, grid, acts);
  box.addEventListener('pointerdown', ev => ev.stopPropagation());
  li.append(box); updateQuadBox();
}
function updateQuadBox() {
  const b = S.blocks[S.sel]; if (!b) return;
  const P = upPts(b.quad);
  document.querySelectorAll('#blockList .quadBox input').forEach(inp => {
    if (document.activeElement !== inp) inp.value = Math.round(P[+inp.dataset.j][+inp.dataset.ax]);
  });
}

// ---------- table editor ----------
function renderTable() {
  if ($('#tab-table').hidden) return;
  const b = S.blocks[S.sel];
  const ok = b && TABLEISH.has(b.cls);
  $('#tableEmpty').hidden = ok; $('#tableUI').hidden = !ok;
  if (!ok) { S.t = null; return; }
  let t = Table.parse(b.content);
  const ui = $('#tableUI');
  if (!t) {
    ui.querySelector('#grid').innerHTML = '';
    $('#tableEmpty').hidden = false; $('#tableEmpty').innerHTML = 'Nội dung block này chưa phải bảng HTML. ';
    const mk = document.createElement('button'); mk.textContent = 'Tạo bảng trống 2 × 2';
    mk.onclick = () => { pushUndo(); b.content = Table.toHtml(Table.empty(2, 2)); b.content_origin = 'human'; changed(true); };
    $('#tableEmpty').append(mk); drawCrop(b); S.t = null; return;
  }
  S.t = t; drawCrop(b);
  if (!document.activeElement || document.activeElement.id !== 'tableHtml') $('#tableHtml').value = b.content;
  const g = $('#grid'); g.innerHTML = '';
  const range = S.tsel && S.tsel.a < t.cells.length && S.tsel.b < t.cells.length ? Table.expandRange(t, t.cells[S.tsel.a], t.cells[S.tsel.b]) : null;
  const head = g.insertRow(); const corner = document.createElement('th'); corner.className = 'gh'; head.append(corner);
  for (let c = 0; c < t.C; c++) { const h = document.createElement('th'); h.className = 'gh'; h.textContent = c + 1; h.title = 'Chọn cả cột'; h.onclick = () => selectLine('c', c); head.append(h); }
  const rows = Array.from({length: t.R}, () => []); t.cells.forEach((x, k) => rows[x.r].push([x, k]));
  for (let r = 0; r < t.R; r++) {
    const tr = g.insertRow(); const rh = document.createElement('th'); rh.className = 'gh'; rh.textContent = r + 1; rh.title = 'Chọn cả hàng'; rh.onclick = () => selectLine('r', r); tr.append(rh);
    for (const [x, k] of rows[r].sort((a, b2) => a[0].c - b2[0].c)) {
      const td = document.createElement(x.head ? 'th' : 'td'); td.textContent = x.text; td.dataset.k = k;
      if (x.rs > 1) td.rowSpan = x.rs; if (x.cs > 1) td.colSpan = x.cs;
      if (range && Table.inRange(x, range)) td.classList.add('rsel');
      td.addEventListener('click', e => { if (td.isContentEditable) return; S.tsel = e.shiftKey && S.tsel ? {a: S.tsel.a, b: k} : {a: k, b: k}; renderTable(); });
      td.addEventListener('dblclick', () => editCell(td, k));
      tr.append(td);
    }
  }
}
function selectLine(kind, n) {
  const t = S.t, pick = t.cells.map((x, k) => [x, k]).filter(([x]) => kind === 'r' ? x.r <= n && n < x.r + x.rs : x.c <= n && n < x.c + x.cs);
  if (!pick.length) return;
  const first = pick.reduce((a, b) => (kind === 'r' ? a[0].c <= b[0].c : a[0].r <= b[0].r) ? a : b);
  const last = pick.reduce((a, b) => (kind === 'r' ? a[0].c + a[0].cs >= b[0].c + b[0].cs : a[0].r + a[0].rs >= b[0].r + b[0].rs) ? a : b);
  S.tsel = {a: first[1], b: last[1]}; renderTable();
}
function editCell(td, k) {
  td.contentEditable = 'true'; td.classList.add('editing'); td.focus();
  document.getSelection().selectAllChildren(td);
  const done = commit => {
    td.removeEventListener('keydown', key); td.removeEventListener('blur', blur);
    if (commit) { const v = td.innerText.replace(/\n$/, ''); if (v !== S.t.cells[k].text) { const t = Table.clone(S.t); t.cells[k].text = v; setTable(t); return; } }
    renderTable();
  };
  const key = e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(true); }
    else if (e.key === 'Escape') { e.preventDefault(); done(false); }
    e.stopPropagation();
  };
  const blur = () => done(true);
  td.addEventListener('keydown', key); td.addEventListener('blur', blur);
}
function setTable(t) {
  const b = S.blocks[S.sel]; pushUndo(); b.content = Table.toHtml(t); b.content_origin = 'human';
  const ta = document.querySelector(`#blockList .card[data-i="${S.sel}"] textarea`); if (ta) ta.value = b.content;
  changed(false);
}
function tableOp(op) {
  const t = S.t; if (!t || !S.tsel) return;
  const g = Table.expandRange(t, t.cells[S.tsel.a], t.cells[S.tsel.b]);
  let n = t;
  if (op === 'merge') n = Table.merge(t, g);
  else if (op === 'split') n = Table.split(t, S.tsel.a);
  else if (op === 'rowAbove') n = Table.insertRow(t, g.r0);
  else if (op === 'rowBelow') n = Table.insertRow(t, g.r1 + 1);
  else if (op === 'colLeft') n = Table.insertCol(t, g.c0);
  else if (op === 'colRight') n = Table.insertCol(t, g.c1 + 1);
  else if (op === 'rowDel') { for (let r = g.r1; r >= g.r0; r--) n = Table.deleteRow(n, r); }
  else if (op === 'colDel') { for (let c = g.c1; c >= g.c0; c--) n = Table.deleteCol(n, c); }
  else if (op === 'head') {
    n = Table.clone(t); const inside = n.cells.filter(x => Table.inRange(x, g)); const all = inside.every(x => x.head);
    inside.forEach(x => (x.head = !all));
  }
  if (n === t) return;
  // keep a sensible selection: the top-left cell of the old range
  const occ = Table.grid(n), r = Math.min(g.r0, n.R - 1), c = Math.min(g.c0, n.C - 1);
  S.tsel = occ[r] && occ[r][c] !== null ? {a: occ[r][c], b: occ[r][c]} : null;
  setTable(n);
}
function drawCrop(b) {
  const cv = $('#tableCrop'); if (!S.img || !S.img.complete || !S.img.naturalWidth) return;
  const [u0, v0, u1, v1] = bbox(upPts(b.quad)), pad = 6, w = u1 - u0 + 2 * pad, h = v1 - v0 + 2 * pad;
  const k = Math.min(2, 1400 / w); cv.width = Math.max(1, w * k); cv.height = Math.max(1, h * k);
  const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.setTransform(k, 0, 0, k, -(u0 - pad) * k, -(v0 - pad) * k); ctx.transform(...affine()); ctx.drawImage(S.img, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// ---------- misc panels ----------
function renderStatus() { document.querySelectorAll('#statusSeg button').forEach(b => b.setAttribute('aria-checked', b.dataset.s === S.status)); }
function renderMeta() {
  const p = S.page, dl = $('#pageMeta'); dl.innerHTML = '';
  const rows = [['Mã trang', S.pageId], ['Bộ', S.set], ['Loại tài liệu', p.doc_type || ''], ['Kích thước', `${p.width} × ${p.height}`],
    ['Hướng trang', `${p.orientation || 0}°`], ['Nguồn nhãn giả', p.label_source || ''], ['Layout người gán cũ', p.ref ? `${p.ref.length} block` : 'không có']];
  for (const [k, v] of rows) { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; dl.append(dt, dd); }
}
function renderProgress() {
  const n = S.pages.length, d = S.pages.filter(p => p.status === 'done').length, sk = S.pages.filter(p => p.status === 'skip').length;
  $('#progress').textContent = `${d}/${n} xong` + (sk ? ` · ${sk} bỏ qua` : '');
}
function renderPageList() {
  if ($('#drawer').hidden) return;
  const q = $('#search').value.trim().toLowerCase(), f = $('#filter').value, ol = $('#pageList'); ol.innerHTML = '';
  for (const p of S.pages) {
    if (q && !p.id.toLowerCase().includes(q) && !(p.doc_type || '').toLowerCase().includes(q)) continue;
    if (f === 'pending' ? !p.n_pending : f === 'ref' ? !p.has_ref : f && p.status !== f) continue;
    const li = document.createElement('li'); if (p.id === S.pageId) li.className = 'cur';
    li.innerHTML = `<span class="dot ${p.status}" title="${STATUS_VI[p.status]}"></span><span class="pid"></span><span class="badge"></span><span class="sub"></span>`;
    li.querySelector('.pid').textContent = p.id; li.querySelector('.badge').textContent = p.n_pending ? `${p.n_pending} chưa chắc` : '';
    li.querySelector('.sub').textContent = (p.doc_type || '') + (p.open_by && p.open_by !== S.user ? ` · ${p.open_by} đang mở` : p.user ? ` · ${p.user}` : '');
    li.onclick = () => loadPage(p.id); ol.append(li);
  }
  const cur = ol.querySelector('.cur'); if (cur) cur.scrollIntoView({block: 'nearest'});
}
function showTab(t) {
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t));
  for (const x of ['blocks', 'table', 'page']) $('#tab-' + x).hidden = x !== t;
  if (t === 'table') renderTable();
}
function askUser() {
  let u = '';
  while (!u) { u = (prompt('Tên người gán (lưu kèm mỗi lần lưu):', S.user) || '').trim(); if (!u && S.user) u = S.user; }
  S.user = u; localStorage.setItem('dbl.user', u); $('#btnUser').textContent = u;
}

// ---------- resizable areas ----------
// drag a splitter to set a CSS width variable on #main; remembered in localStorage, double-click resets
function splitter(h, cssVar, def, min, widthAt, key) {
  const main = $('#main'), max = () => window.innerWidth - 360;
  const set = w => { w = Math.round(Math.min(max(), Math.max(min, w))); main.style.setProperty(cssVar, w + 'px'); return w; };
  const saved = +localStorage.getItem(key); if (saved) set(saved);
  h.addEventListener('pointerdown', e => {
    e.preventDefault(); h.setPointerCapture(e.pointerId); h.classList.add('active'); document.body.classList.add('resizing');
    const mv = ev => { set(widthAt(ev)); cancelAnimationFrame(S.rafRs); S.rafRs = requestAnimationFrame(renderStage); };
    const up = ev => {
      h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up);
      h.classList.remove('active'); document.body.classList.remove('resizing');
      localStorage.setItem(key, set(widthAt(ev))); fit(); renderTable();
    };
    h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up);
  });
  h.addEventListener('dblclick', () => { localStorage.removeItem(key); set(def); fit(); renderTable(); });
}

// ---------- wiring ----------
function wire() {
  document.querySelectorAll('#tools [data-mode]').forEach(b => (b.onclick = () => setMode(b.dataset.mode)));
  for (const id of ['optWords', 'optRef', 'optRO']) $('#' + id).onchange = renderStage;
  document.querySelectorAll('#quadSeg button').forEach(b => (b.onclick = () => setQuadFree(b.dataset.q === 'free')));
  setQuadFree(S.quadFree);
  $('#btnFit').onclick = fit; $('#btnUndo').onclick = undo; $('#btnRedo').onclick = redo;
  $('#btnPrev').onclick = () => step(-1); $('#btnNext').onclick = () => step(1);
  $('#btnList').onclick = () => { $('#drawer').hidden = !$('#drawer').hidden; renderPageList(); setTimeout(fit, 0); };
  $('#search').oninput = renderPageList; $('#filter').onchange = renderPageList;
  $('#setSel').onchange = async () => { if (await save()) loadSet($('#setSel').value); };
  document.querySelectorAll('#statusSeg button').forEach(b => (b.onclick = () => { S.status = b.dataset.s; renderStatus(); S.dirty = true; save(); }));
  document.querySelectorAll('.tabs button').forEach(b => (b.onclick = () => showTab(b.dataset.tab)));
  $('#orderDone').onclick = finishOrder; $('#orderCancel').onclick = () => setMode('select');
  $('#note').oninput = () => { S.note = $('#note').value; S.dirty = true; setSave('Chưa lưu', 'dirty'); clearTimeout(S.saveTimer); S.saveTimer = setTimeout(save, 4000); };
  $('#btnUseRef').onclick = () => {
    if (!confirm('Thay toàn bộ block hiện tại bằng layout người gán cũ? (có thể hoàn tác)')) return;
    pushUndo();
    S.blocks = S.page.ref.map(r => ({cls: r.cls, quad: r.quad.slice(), content: r.content || '', pending: false, origin: 'human_v1', content_origin: 'human_v1'}));
    S.sel = -1; changed(true);
  };
  $('#btnResetPseudo').onclick = () => { if (!confirm('Bỏ mọi sửa đổi trên trang này và quay về nhãn giả? (có thể hoàn tác)')) return; pushUndo(); S.blocks = pseudoBlocks(); S.sel = -1; changed(true); };
  const ops = {tMerge: 'merge', tSplit: 'split', tRowAbove: 'rowAbove', tRowBelow: 'rowBelow', tRowDel: 'rowDel', tColLeft: 'colLeft', tColRight: 'colRight', tColDel: 'colDel', tHead: 'head'};
  for (const [id, op] of Object.entries(ops)) $('#' + id).onclick = () => tableOp(op);
  $('#tApplyHtml').onclick = () => {
    const t = Table.parse($('#tableHtml').value); if (!t) { alert('Không đọc được <table> trong HTML này.'); return; }
    S.tsel = null; setTable(t);
  };
  splitter($('#splitPanel'), '--panel-w', 480, 300, e => window.innerWidth - e.clientX, 'dbl.panelW');
  splitter($('#splitDrawer'), '--drawer-w', 280, 180, e => e.clientX, 'dbl.drawerW');
  $('#btnHelp').onclick = () => $('#help').showModal();
  $('#btnUser').onclick = askUser;
  window.addEventListener('resize', () => fit());
  window.addEventListener('beforeunload', e => { if (S.dirty) { save(); e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('keydown', e => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); S.dirty = true; save(); return; }
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (e.ctrlKey || e.metaKey) return;
    if (e.key === ' ') { S.space = true; e.preventDefault(); return; }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); if (S.sel >= 0) moveBlock(S.sel, e.key === 'ArrowUp' ? -1 : 1); return; }
    if (S.mode === 'order') { if (e.key === 'Enter') finishOrder(); if (e.key === 'Escape') setMode('select'); return; }
    const tableOpen = !$('#tab-table').hidden && S.t && S.tsel;
    const k = e.key.toLowerCase();
    if (tableOpen && k === 'm') return tableOp('merge');
    if (tableOpen && k === 's') return tableOp('split');
    if (k === 'q') { setQuadFree(!S.quadFree); return; }
    if (k === 'v') setMode('select'); else if (k === 'b') setMode('draw'); else if (k === 'o') setMode('order');
    else if (k === 'n') step(1); else if (k === 'p') step(-1); else if (k === 'f') fit();
    else if (k === 'w') { $('#optWords').checked = !$('#optWords').checked; renderStage(); }
    else if (k === 'r') { $('#optRef').checked = !$('#optRef').checked; renderStage(); }
    else if (k === 'l') $('#btnList').click();
    else if (k === '?') $('#help').showModal();
    else if (e.key === 'Escape') { S.sel = -1; S.tsel = null; renderStage(); markCard(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel >= 0) delBlock(S.sel);
    else if (e.key === 'Tab' && S.blocks.length) { e.preventDefault(); select((S.sel + (e.shiftKey ? -1 : 1) + S.blocks.length) % S.blocks.length); }
    else if (e.key === 'Enter' && S.sel >= 0) { e.preventDefault(); focusContent(); }
  });
  document.addEventListener('keyup', e => { if (e.key === ' ') S.space = false; });
}

(async function main() {
  wire();
  if (!S.user) askUser(); else $('#btnUser').textContent = S.user;
  await loadSets();
  const [hs, hp] = decodeURIComponent(location.hash.slice(1)).split('/');
  const set = hs && S.sets[hs] ? hs : Object.keys(S.sets)[0];
  if (set) await loadSet(set, hp);
  window.addEventListener('hashchange', async () => {          // deep links: #<set>/<page_id>
    const [s2, p2] = decodeURIComponent(location.hash.slice(1)).split('/');
    if (s2 && s2 !== S.set && S.sets[s2]) { if (await save()) loadSet(s2, p2); }
    else if (p2 && p2 !== S.pageId && S.pages.some(p => p.id === p2)) loadPage(p2);
  });
  setInterval(() => { if (S.pageId) api(`/api/page/${S.pageId}/open`, {user: S.user}).catch(() => {}); }, 120000);
})();
