// ---------------------------------------------------------------------------
// Pan/zoom views, source viewer, overlay drawing, loupe, point interaction
// ---------------------------------------------------------------------------
class View {
  constructor(el) {
    this.el = el;
    this.scale = 1; this.tx = 0; this.ty = 0;      // screen(css px) = content * scale + t
    this.cw = 1; this.ch = 1;                      // viewport size in css px
    this.x0 = 0; this.y0 = 0; this.w = 1; this.h = 1; // content extents
    this.auto = true;                              // keep fitted until the user zooms/pans
  }
  setContent(x0, y0, w, h) {
    const same = this.x0 === x0 && this.y0 === y0 && this.w === w && this.h === h;
    this.x0 = x0; this.y0 = y0; this.w = Math.max(1e-6, w); this.h = Math.max(1e-6, h);
    if (!same && this.auto) this.fit();
  }
  resize() {
    const r = this.el.getBoundingClientRect();
    this.cw = Math.max(1, r.width); this.ch = Math.max(1, r.height);
    if (this.auto) this.fit();
  }
  fitScale() { return Math.min(this.cw / this.w, this.ch / this.h) * 0.97; }
  fit() {
    this.scale = this.fitScale();
    this.tx = (this.cw - this.w * this.scale) / 2 - this.x0 * this.scale;
    this.ty = (this.ch - this.h * this.scale) / 2 - this.y0 * this.scale;
    this.auto = true;
  }
  zoomAt(sx, sy, factor) {
    const s = clamp(this.scale * factor, Math.min(this.fitScale() * 0.25, 1), 64);
    const k = s / this.scale;
    this.tx = sx - (sx - this.tx) * k;
    this.ty = sy - (sy - this.ty) * k;
    this.scale = s;
    this.auto = false;
  }
  setScaleCentered(s) { this.zoomAt(this.cw / 2, this.ch / 2, s / this.scale); }
  pan(dx, dy) { this.tx += dx; this.ty += dy; this.auto = false; }
  toContent(sx, sy) { return [(sx - this.tx) / this.scale, (sy - this.ty) / this.scale]; }
  toScreen(x, y) { return [x * this.scale + this.tx, y * this.scale + this.ty]; }
}

const srcView = new View(null);
const outView = new View(null);

/** Viewer clicks do not move the focus by themselves; leave any sidebar input so that keys reach the viewer. */
function blurActive() { const a = document.activeElement; if (a && a !== document.body && a.blur) a.blur(); }

function capturePointer(el, e) { try { el.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ } }

function localXY(el, e) {
  const r = el.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

function sizeCanvas(canvas, view) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(view.cw * dpr)), h = Math.max(1, Math.round(view.ch * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  return dpr;
}

// ---- overlay (shared by the viewer and the comparison sheet) -----------------
const COL = { a: '#ffe600', b: '#ff2bd6', mid: '#00e5ff', dark: 'rgba(0,0,0,.85)' };

function overlayPaths() {
  const paths = [];
  const n = S.corners.length;
  if (n === 4 && S.mapping && S.midsOn && S.mids) {
    for (let e = 0; e < 4; e++) paths.push(RQCore.sampleEdge(S.mapping, e, 48));
  } else {
    const m = n === 4 ? 4 : n - 1;
    for (let i = 0; i < m; i++) {
      const p = S.corners[i], q = S.corners[(i + 1) % 4];
      paths.push([p[0], p[1], q[0], q[1]]);
    }
  }
  return paths;
}

/**
 * Draws lines, markers and labels. P maps image coords to canvas coords,
 * k scales all sizes (1 on screen), opt.labels: 'full' | 'short'.
 */
function drawOverlay(g, P, k, opt) {
  opt = opt || {};
  const n = S.corners.length;
  if (!n) return;
  g.save();
  g.lineJoin = 'round'; g.lineCap = 'butt';
  const trace = (arr) => {
    g.beginPath();
    let pen = false;
    for (let i = 0; i < arr.length; i += 2) {
      if (!isFinite(arr[i]) || !isFinite(arr[i + 1])) { pen = false; continue; }
      const s = P(arr[i], arr[i + 1]);
      if (pen) g.lineTo(s[0], s[1]); else g.moveTo(s[0], s[1]);
      pen = true;
    }
  };
  const paths = overlayPaths();
  const dash = 7 * k;
  for (const arr of paths) {
    trace(arr); g.setLineDash([]); g.strokeStyle = COL.dark; g.lineWidth = 4 * k; g.stroke();
    trace(arr); g.setLineDash([dash, dash]); g.lineDashOffset = 0; g.strokeStyle = COL.a; g.lineWidth = 1.8 * k; g.stroke();
    trace(arr); g.lineDashOffset = dash; g.strokeStyle = COL.b; g.stroke();
  }
  g.setLineDash([]);

  // centroid: labels are pushed away from it
  let cx = 0, cy = 0;
  for (const p of S.corners) { cx += p[0]; cy += p[1]; }
  cx /= n; cy /= n;
  const c = P(cx, cy);

  const label = (s, text, color, away) => {
    g.font = '600 ' + (11 * k) + 'px system-ui, "Segoe UI", sans-serif';
    const tw = g.measureText(text).width, th = 15 * k, pad = 4 * k, off = 11 * k;
    let dx = s[0] - c[0], dy = s[1] - c[1];
    if (!away || (Math.abs(dx) < 1 && Math.abs(dy) < 1)) { dx = 1; dy = -1; }
    let bx = dx >= 0 ? s[0] + off : s[0] - off - tw - 2 * pad;
    let by = dy >= 0 ? s[1] + off : s[1] - off - th;
    const B = opt.bounds;
    if (B) { // keep labels inside the visible area: flip to the other side of the point if needed
      if (bx < B[0]) bx = s[0] + off; else if (bx + tw + 2 * pad > B[2]) bx = s[0] - off - tw - 2 * pad;
      if (by < B[1]) by = s[1] + off; else if (by + th > B[3]) by = s[1] - off - th;
    }
    g.fillStyle = 'rgba(0,0,0,.72)';
    g.beginPath(); g.rect(bx, by, tw + 2 * pad, th); g.fill();
    g.fillStyle = color; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText(text, bx + pad, by + th / 2 + 0.5 * k);
  };

  if (S.midsOn && S.mids) {
    for (let j = 0; j < 4; j++) {
      const m = S.mids[j], s = P(m[0], m[1]);
      const hot = S.selected === 4 + j || S.hover === 4 + j;
      const r = (hot ? 7 : 5.5) * k;
      g.beginPath(); g.moveTo(s[0], s[1] - r); g.lineTo(s[0] + r, s[1]); g.lineTo(s[0], s[1] + r); g.lineTo(s[0] - r, s[1]); g.closePath();
      g.fillStyle = hot ? '#fff' : COL.mid; g.fill();
      g.strokeStyle = '#000'; g.lineWidth = 1.5 * k; g.stroke();
      g.beginPath(); g.arc(s[0], s[1], 1 * k, 0, 6.2832); g.fillStyle = '#000'; g.fill();
      label(s, opt.labels === 'short' ? MID_NAMES[j] : MID_NAMES[j] + '  ' + fmt1(m[0]) + ', ' + fmt1(m[1]), COL.mid, true);
    }
  }
  for (let i = 0; i < n; i++) {
    const p = S.corners[i], s = P(p[0], p[1]);
    const hot = S.selected === i || S.hover === i;
    const r = (hot ? 9 : 7) * k;
    g.beginPath(); g.arc(s[0], s[1], r, 0, 6.2832);
    g.strokeStyle = '#000'; g.lineWidth = 4 * k; g.stroke();
    g.strokeStyle = hot ? '#fff' : COL.a; g.lineWidth = 2 * k; g.stroke();
    // open crosshair so the exact pixel stays visible
    g.beginPath();
    for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      g.moveTo(s[0] + d[0] * 2.5 * k, s[1] + d[1] * 2.5 * k);
      g.lineTo(s[0] + d[0] * (r + 4 * k), s[1] + d[1] * (r + 4 * k));
    }
    g.strokeStyle = '#000'; g.lineWidth = 3 * k; g.stroke();
    g.strokeStyle = hot ? '#fff' : COL.a; g.lineWidth = 1.2 * k; g.stroke();
    label(s, opt.labels === 'short' ? (i + 1) + ' ' + CORNER_NAMES[i]
      : (i + 1) + ' ' + CORNER_NAMES[i] + '  ' + fmt1(p[0]) + ', ' + fmt1(p[1]), '#fff', n >= 3);
  }
  g.restore();
}

// ---- source viewer -----------------------------------------------------------
const SV = { el: null, canvas: null, g: null, drag: null, keys: { ctrl: false, shift: false }, last: null, inside: false };

function drawSrc() {
  const view = srcView;
  const dpr = sizeCanvas(SV.canvas, view);
  const g = SV.g;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, SV.canvas.width, SV.canvas.height);
  if (!S.src) return;
  g.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.tx, dpr * view.ty);
  g.imageSmoothingEnabled = view.scale * dpr < 3;
  g.imageSmoothingQuality = 'high';
  g.drawImage(S.src, 0, 0);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawOverlay(g, (x, y) => view.toScreen(x, y), 1, { labels: 'full', bounds: [0, 0, view.cw, view.ch] });
  $('#srcZoom').textContent = Math.round(view.scale * 100) + '%';
}

function hitTest(sx, sy) {
  let best = -1, bd = 14;
  const test = (p, idx) => {
    if (!p) return;
    const s = srcView.toScreen(p[0], p[1]);
    const d = Math.hypot(s[0] - sx, s[1] - sy);
    if (d < bd) { bd = d; best = idx; }
  };
  if (S.midsOn && S.mids) S.mids.forEach((p, j) => test(p, 4 + j));
  S.corners.forEach((p, i) => test(p, i));
  return best;
}

function updateSrcCursor() {
  const el = SV.el;
  let c = 'c-grab';
  if (!S.src) c = '';
  else if (SV.drag && SV.drag.kind === 'pan') c = 'c-grabbing';
  else if (SV.drag && SV.drag.kind === 'point') c = 'c-move';
  else if (SV.keys.ctrl) c = S.corners.length < 4 ? 'c-cross' : 'c-no';
  else if (SV.keys.shift) c = S.hover >= 0 ? 'c-move' : '';
  el.className = 'viewport' + (c ? ' ' + c : '');
}

function drawLoupe(ix, iy, sx, sy) {
  const L = $('#loupe');
  const show = !!S.src && SV.inside && ((SV.keys.ctrl && S.corners.length < 4) || (SV.drag && SV.drag.kind === 'point'));
  L.style.display = show ? 'block' : 'none';
  if (!show) return;
  const size = 168, dpr = window.devicePixelRatio || 1;
  if (L.width !== size * dpr) { L.width = size * dpr; L.height = size * dpr; }
  // keep the loupe away from the pointer
  L.classList.toggle('left', sx > srcView.cw - size - 40 && sy < size + 40);
  const g = L.getContext('2d');
  const mag = clamp(srcView.scale * 3, 6, 24);
  const span = size / mag;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#222'; g.fillRect(0, 0, size, size);
  g.imageSmoothingEnabled = false;
  g.save();
  g.translate(size / 2, size / 2); g.scale(mag, mag); g.translate(-ix, -iy);
  g.drawImage(S.src, 0, 0);
  g.restore();
  g.strokeStyle = 'rgba(0,0,0,.9)'; g.lineWidth = 3;
  const h = size / 2;
  const cross = () => { g.beginPath(); g.moveTo(h, 0); g.lineTo(h, h - 6); g.moveTo(h, h + 6); g.lineTo(h, size); g.moveTo(0, h); g.lineTo(h - 6, h); g.moveTo(h + 6, h); g.lineTo(size, h); g.stroke(); };
  cross(); g.strokeStyle = COL.a; g.lineWidth = 1; cross();
  const txt = fmt1(ix) + ', ' + fmt1(iy);
  g.font = '600 11px ui-monospace, Consolas, monospace';
  g.fillStyle = 'rgba(0,0,0,.75)'; g.fillRect(0, size - 17, g.measureText(txt).width + 10, 17);
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(txt, 5, size - 8);
  void span;
}

function srcPointerInfo(e) {
  const [sx, sy] = localXY(SV.el, e);
  const [ix, iy] = srcView.toContent(sx, sy);
  return { sx, sy, ix, iy };
}

function refreshPointerUI() {
  if (!SV.last) return;
  const { sx, sy, ix, iy } = SV.last;
  const inImg = S.src && ix >= 0 && iy >= 0 && ix <= S.srcW && iy <= S.srcH;
  $('#stPos').textContent = inImg ? 'x ' + fmt1(ix) + '  y ' + fmt1(iy) : '';
  let hover = -1;
  if (S.src && !SV.drag && SV.keys.shift && SV.inside) hover = hitTest(sx, sy);
  if (SV.drag && SV.drag.kind === 'point') hover = SV.drag.idx;
  if (hover !== S.hover) { S.hover = hover; requestDraw(); }
  updateSrcCursor();
  if (SV.drag && SV.drag.kind === 'point') {
    const p = getPoint(SV.drag.idx);
    if (p) drawLoupe(p[0], p[1], sx, sy);
  } else drawLoupe(clamp(ix, 0, S.srcW), clamp(iy, 0, S.srcH), sx, sy);
}

function initSrcViewer() {
  SV.el = $('#srcView');
  SV.canvas = $('#srcCanvas');
  SV.g = SV.canvas.getContext('2d');
  srcView.el = SV.el;
  const el = SV.el;

  el.addEventListener('pointerdown', (e) => {
    if (!S.src || (e.button !== 0 && e.button !== 1)) return;
    if (e.target.closest && e.target.closest('button')) return;
    e.preventDefault();
    blurActive();
    const info = srcPointerInfo(e);
    SV.last = info;
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.button === 0 && ctrl) {
      if (S.corners.length >= 4) { setStatus('All four corners are already placed. Hold Shift and drag a point to move it, or use Undo.', 'err'); return; }
      pushUndo();
      S.corners.push([round1(clamp(info.ix, 0, S.srcW)), round1(clamp(info.iy, 0, S.srcH))]);
      S.selected = S.corners.length - 1;
      changed();
      setStatus(defaultHint());
      return;
    }
    if (e.button === 0 && e.shiftKey) {
      const idx = hitTest(info.sx, info.sy);
      if (idx < 0) return;
      const p = getPoint(idx);
      pushUndo();
      S.selected = idx;
      SV.drag = { kind: 'point', idx, id: e.pointerId, ox: p[0] - info.ix, oy: p[1] - info.iy };
      capturePointer(el, e);
      changed();
      refreshPointerUI();
      return;
    }
    SV.drag = { kind: 'pan', id: e.pointerId, x: e.clientX, y: e.clientY };
    capturePointer(el, e);
    updateSrcCursor();
  });

  el.addEventListener('pointermove', (e) => {
    SV.inside = true;
    SV.keys.ctrl = e.ctrlKey || e.metaKey; SV.keys.shift = e.shiftKey;
    const info = srcPointerInfo(e);
    SV.last = info;
    const d = SV.drag;
    if (d && d.id === e.pointerId) {
      if (d.kind === 'pan') {
        srcView.pan(e.clientX - d.x, e.clientY - d.y);
        d.x = e.clientX; d.y = e.clientY;
        requestDraw();
      } else if (d.kind === 'point') {
        setPoint(d.idx, info.ix + d.ox, info.iy + d.oy);
        changed();
      }
    }
    refreshPointerUI();
  });

  const endDrag = (e) => {
    const d = SV.drag;
    if (!d || d.id !== e.pointerId) return;
    SV.drag = null;
    if (d.kind === 'point') { dropUndoIfSame(); changed(); }
    refreshPointerUI();
  };
  el.addEventListener('pointerup', endDrag);
  el.addEventListener('pointercancel', endDrag);
  el.addEventListener('pointerleave', () => { SV.inside = false; $('#stPos').textContent = ''; if (!SV.drag) { $('#loupe').style.display = 'none'; if (S.hover !== -1) { S.hover = -1; requestDraw(); } } });
  el.addEventListener('pointerenter', () => { SV.inside = true; });
  el.addEventListener('contextmenu', (e) => { if (e.ctrlKey) e.preventDefault(); });
  el.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });

  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!S.src) return;
    const [sx, sy] = localXY(el, e);
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    srcView.zoomAt(sx, sy, Math.exp(-clamp(dy, -300, 300) * 0.0016));
    SV.last = srcPointerInfo(e);
    requestDraw();
    refreshPointerUI();
  }, { passive: false });

  const keySync = (e) => {
    const ctrl = e.ctrlKey || e.metaKey, shift = e.shiftKey;
    if (ctrl !== SV.keys.ctrl || shift !== SV.keys.shift) {
      SV.keys.ctrl = ctrl; SV.keys.shift = shift;
      refreshPointerUI();
    }
  };
  window.addEventListener('keydown', keySync);
  window.addEventListener('keyup', keySync);
  window.addEventListener('blur', () => { SV.keys.ctrl = SV.keys.shift = false; refreshPointerUI(); updateSrcCursor(); });

  $('#btnSrcFit').addEventListener('click', () => { srcView.fit(); requestDraw(); });
  $('#btnSrc100').addEventListener('click', () => { srcView.setScaleCentered(1); requestDraw(); });
  $('#btnSrcIn').addEventListener('click', () => { srcView.zoomAt(srcView.cw / 2, srcView.ch / 2, 1.3); requestDraw(); });
  $('#btnSrcOut').addEventListener('click', () => { srcView.zoomAt(srcView.cw / 2, srcView.ch / 2, 1 / 1.3); requestDraw(); });
}

/** Generic pan/zoom wiring for the result viewer. */
function attachPanZoom(el, view, onChange, enabled) {
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if ((e.button !== 0 && e.button !== 1) || !enabled()) return;
    if (e.target.closest && e.target.closest('button')) return;
    e.preventDefault();
    blurActive();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    capturePointer(el, e);
    el.classList.replace('c-grab', 'c-grabbing');
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    view.pan(e.clientX - drag.x, e.clientY - drag.y);
    drag.x = e.clientX; drag.y = e.clientY;
    onChange();
  });
  const end = (e) => { if (drag && drag.id === e.pointerId) { drag = null; el.classList.replace('c-grabbing', 'c-grab'); } };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!enabled()) return;
    const [sx, sy] = localXY(el, e);
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    view.zoomAt(sx, sy, Math.exp(-clamp(dy, -300, 300) * 0.0016));
    onChange();
  }, { passive: false });
}
