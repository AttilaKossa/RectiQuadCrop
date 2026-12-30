// ---------------------------------------------------------------------------
// Base: configuration, state, helpers, undo, derived values
// ---------------------------------------------------------------------------
const APP = {
  name: 'RectiQuadCrop',
  version: '1.0.0',
  author: 'Attila KOSSA',
  repoUrl: 'https://github.com/AttilaKossa/RectiQuadCrop',
  // Buy Me a Coffee: for now this is the main page. Put your own page address here when it exists:
  donateUrl: 'https://buymeacoffee.com/',
};

const LIMITS = {
  warnMP: 40, warnBytes: 80 * 1048576,   // ask before decoding
  hardMP: 100, hardSide: 11000,          // always reduce beyond this
  reduceMP: 24,                          // size of the reduced working copy
  maxOutSide: 16384, maxOutMP: 100, warnOutMP: 50,
};

const CORNER_NAMES = ['TL', 'TR', 'BR', 'BL'];
const CORNER_LONG = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
const MID_NAMES = ['T', 'R', 'B', 'L'];
const MID_LONG = ['top', 'right', 'bottom', 'left'];

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round1 = (v) => Math.round(v * 10) / 10;
const fmt1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
const fmtInt = (v) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- persistent preferences -------------------------------------------------
const PREF_KEY = 'rectiquadcrop.prefs.v1';
const PREF_FIELDS = ['theme', 'layout', 'split', 'outside', 'margin', 'interp', 'format', 'quality',
  'keepExif', 'saveRect', 'saveCmp', 'saveCmpPdf', 'keepPoints', 'welcome'];

const S = {
  // image
  file: null, fileName: '', fileSize: 0, fileType: '', exif: null,
  src: null, srcW: 0, srcH: 0,          // working canvas (after EXIF orientation + user rotation)
  origW: 0, origH: 0,                   // full size of the opened image (same orientation as src)
  reduced: 1,                           // srcW / origW
  rotation: 0,                          // user quarter turns, clockwise
  srcVersion: 0,
  // points
  corners: [], mids: null, midsOn: false,
  selected: -1, hover: -1,              // 0..3 corners, 4..7 midpoints
  undo: [], redo: [],
  // correction
  aspect: 1, aspectSrc: 'auto',         // auto | manual | estimate | preset
  outside: 'crop', margin: 5,
  interp: 'bicubic',
  // export
  outW: 1920, outWAuto: true,
  format: 'jpg', quality: 92, keepExif: false,
  saveRect: true, saveCmp: false, saveCmpPdf: false,
  baseName: '', baseNameAuto: true,
  keepPoints: false,
  // ui
  theme: 'dark', layout: 'cols', split: 0.5,
  welcome: true,                        // show the short introduction when the page loads
  // derived
  mapping: null, quad: null,
  margins: { top: 0, right: 0, bottom: 0, left: 0 }, // shown margin per side (fractions), limited by the photo
  busy: false,
};

function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) || 'null');
    if (p && typeof p === 'object') {
      for (const k of PREF_FIELDS) { if (k in p && typeof p[k] === typeof S[k]) S[k] = p[k]; }
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
      S.theme = 'light';
    }
  } catch (e) { /* storage unavailable – ignore */ }
  S.margin = clamp(+S.margin || 0, 0, 300);
  S.quality = clamp(Math.round(+S.quality || 92), 30, 100);
  S.split = clamp(+S.split || 0.5, 0.15, 0.85);
}
function savePrefs() {
  try {
    const p = {};
    for (const k of PREF_FIELDS) p[k] = S[k];
    localStorage.setItem(PREF_KEY, JSON.stringify(p));
  } catch (e) { /* ignore */ }
}

// ---- status line -------------------------------------------------------------
let statusTimer = 0;
function setStatus(text, kind, sticky) {
  const el = $('#stMsg');
  el.textContent = text;
  el.className = 'msg' + (kind ? ' ' + kind : '');
  clearTimeout(statusTimer);
  if (!sticky && kind) statusTimer = setTimeout(() => { el.className = 'msg'; el.textContent = defaultHint(); }, 6000);
}
function defaultHint() {
  if (!S.src) return 'Open an image to start.';
  const n = S.corners.length;
  if (n < 4) return 'Hold Ctrl and click corner ' + (n + 1) + ' of 4: ' + CORNER_LONG[n] + '.';
  if (S.midsOn) return 'Hold Shift and drag the cyan midpoints onto the curved edges. Then export.';
  return 'All four corners set. Shift+drag to adjust, then export.';
}

// ---- undo / redo -------------------------------------------------------------
function snapshot() {
  return {
    corners: S.corners.map((p) => p.slice()),
    mids: S.mids ? S.mids.map((p) => p.slice()) : null,
    midsOn: S.midsOn,
  };
}
function sameSnap(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function pushUndo() {
  S.undo.push(snapshot());
  if (S.undo.length > 300) S.undo.shift();
  S.redo.length = 0;
}
/** Drops the newest undo entry if nothing changed since it was taken. */
function dropUndoIfSame() {
  const last = S.undo[S.undo.length - 1];
  if (last && sameSnap(last, snapshot())) S.undo.pop();
}
function restoreSnap(s) {
  S.corners = s.corners.map((p) => p.slice());
  S.mids = s.mids ? s.mids.map((p) => p.slice()) : null;
  S.midsOn = s.midsOn;
  if (S.selected >= S.corners.length && S.selected < 4) S.selected = -1;
  if (S.selected >= 4 && !S.midsOn) S.selected = -1;
}
function undo() {
  if (!S.undo.length || SV.drag) return;
  S.redo.push(snapshot());
  restoreSnap(S.undo.pop());
  changed();
}
function redo() {
  if (!S.redo.length || SV.drag) return;
  S.undo.push(snapshot());
  restoreSnap(S.redo.pop());
  changed();
}

// ---- point helpers -----------------------------------------------------------
function correctionLabel() { return S.midsOn && S.mids ? 'Perspective + curvature (8 points)' : 'Perspective (4 points)'; }

function getPoint(idx) { return idx < 4 ? S.corners[idx] : (S.mids ? S.mids[idx - 4] : null); }

/** Moves a corner or midpoint. Midpoints keep their offset from the edge when a corner moves. */
function setPoint(idx, x, y) {
  x = round1(clamp(x, 0, S.srcW));
  y = round1(clamp(y, 0, S.srcH));
  if (idx >= 4) { if (S.mids) S.mids[idx - 4] = [x, y]; return; }
  if (!S.corners[idx]) return;
  let before = null;
  if (S.mids && S.corners.length === 4) before = RQCore.baseMidpoints(S.corners);
  S.corners[idx] = [x, y];
  if (before) {
    const after = RQCore.baseMidpoints(S.corners);
    if (after) for (let j = 0; j < 4; j++) {
      // no rounding here: rounding on every mouse move would let the midpoints drift off the edge
      S.mids[j] = [S.mids[j][0] + after[j][0] - before[j][0], S.mids[j][1] + after[j][1] - before[j][1]];
    }
  }
}

function defaultMids() {
  const m = S.corners.length === 4 ? RQCore.baseMidpoints(S.corners) : null;
  return m ? m.map((p) => [p[0], p[1]]) : null;
}

function setMidsOn(on) {
  if (on === S.midsOn) return true;
  if (on) {
    const m = defaultMids();
    if (!m) return false;
    pushUndo();
    S.midsOn = true; S.mids = m;
  } else {
    pushUndo();
    S.midsOn = false; S.mids = null;
    if (S.selected >= 4) S.selected = -1;
  }
  return true;
}

// ---- derived geometry --------------------------------------------------------
function recompute() {
  S.mapping = null; S.quad = null;
  if (S.corners.length === 4) {
    S.quad = RQCore.quadInfo(S.corners);
    S.mapping = RQCore.makeMapping({ corners: S.corners, mids: S.midsOn ? S.mids : null });
    if (S.aspectSrc === 'auto') S.aspect = RQCore.defaultAspect(S.corners);
    if (S.outWAuto) S.outW = RQCore.defaultWidth(S.corners);
  }
  S.aspect = clamp(S.aspect || 1, 0.05, 20);
  S.outW = clamp(Math.round(S.outW || 1), 16, LIMITS.maxOutSide);
  S.margins = RQCore.fitMargins(S.mapping, S.srcW, S.srcH, S.outside === 'show' ? S.margin / 100 : 0);
}

/** Output geometry in export pixels: the rectangle plus the margin that is shown and exported. */
function outGeom() {
  const rectW = S.outW;
  const rectH = Math.max(1, Math.round(rectW / S.aspect));
  const m = S.margins, px = (f, size) => Math.floor(f * size + 1e-6);
  const padL = px(m.left, rectW), padR = px(m.right, rectW), padT = px(m.top, rectH), padB = px(m.bottom, rectH);
  return {
    rectW, rectH, padL, padR, padT, padB,
    totalW: rectW + padL + padR, totalH: rectH + padT + padB,
    u0: -padL / rectW, v0: -padT / rectH, u1: 1 + padR / rectW, v1: 1 + padB / rectH,
  };
}

/** True if the photo ends before the requested margin on at least one side. */
function marginLimited() {
  const want = S.margin / 100, m = S.margins;
  return !!S.mapping && S.outside === 'show' && Math.min(m.top, m.right, m.bottom, m.left) < want - 0.0005;
}
function marginText() {
  const m = S.margins, pc = (v) => String(+(v * 100).toFixed(1));
  if (!marginLimited()) return S.margin + '%';
  return 'T ' + pc(m.top) + ', R ' + pc(m.right) + ', B ' + pc(m.bottom) + ', L ' + pc(m.left) + ' %';
}

// ---- dialogs -------------------------------------------------------------------
/** Shows a modal with buttons; resolves with the id of the pressed button (or null on Esc). */
function askDialog(title, html, buttons) {
  return new Promise((resolve) => {
    const dlg = $('#dlgMsg');
    $('#msgTitle').textContent = title;
    $('#msgBody').innerHTML = html;
    const foot = $('#msgFoot');
    foot.textContent = '';
    let result = null;
    for (const b of buttons) {
      const el = document.createElement('button');
      el.className = 'btn' + (b.primary ? ' primary' : '');
      el.textContent = b.label;
      el.addEventListener('click', () => { result = b.id; dlg.close(); });
      foot.appendChild(el);
    }
    dlg.addEventListener('close', () => resolve(result), { once: true });
    dlg.showModal();
  });
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
