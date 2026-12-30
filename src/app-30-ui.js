// ---------------------------------------------------------------------------
// UI: file opening, rotation, sidebar panels, theme, layout, keyboard
// ---------------------------------------------------------------------------

// ---- opening images ----------------------------------------------------------
async function openFile(file) {
  if ($('#dlgWelcome').open) $('#dlgWelcome').close();   // a photo was dropped or pasted onto it
  if (!file || S.busy || S.opening) return;
  S.opening = true;
  try { await openFileInner(file); } finally { S.opening = false; }
}

async function openFileInner(file) {
  if (file.type && !/^image\//.test(file.type)) { setStatus('"' + file.name + '" is not an image file.', 'err'); return; }
  setStatus('Reading ' + file.name + ' …', '', true);
  let sniff = null, exif = null;
  try {
    const head = new Uint8Array(await file.slice(0, 1048576).arrayBuffer());
    sniff = RQIO.sniffImage(head);
    exif = RQIO.parseExif(head);
  } catch (e) { /* header could not be read – the decoder decides */ }

  let reduceTo = 0; // megapixels; 0 = full resolution
  const check = async (w, h) => {
    const mp = w * h / 1e6;
    const hard = mp > LIMITS.hardMP || Math.max(w, h) > LIMITS.hardSide;
    const warn = mp > LIMITS.warnMP || file.size > LIMITS.warnBytes;
    if (!hard && !warn) return true;
    const desc = '<p><b>' + escapeHtml(file.name) + '</b> is ' + fmtInt(w) + ' × ' + fmtInt(h) + ' px (' + mp.toFixed(1) + ' megapixels, ' + RQIO.formatBytes(file.size) + ').</p>';
    if (hard) {
      const a = await askDialog('Very large image', desc + '<p>This is beyond what browsers handle reliably. It can be opened as a reduced working copy of about ' + LIMITS.reduceMP + ' megapixels; coordinates and export sizes will refer to that copy.</p><p class="hint">Decoding still needs a lot of memory and may take a while.</p>',
        [{ id: 'cancel', label: 'Cancel' }, { id: 'reduce', label: 'Open reduced copy', primary: true }]);
      if (a !== 'reduce') return false;
      reduceTo = LIMITS.reduceMP;
      return true;
    }
    const a = await askDialog('Large image', desc + '<p>Working at full resolution needs roughly ' + RQIO.formatBytes(w * h * 4 * 4) + ' of memory and may be slow. A reduced working copy (about ' + LIMITS.reduceMP + ' megapixels) is usually enough for screen-sized results.</p>',
      [{ id: 'cancel', label: 'Cancel' }, { id: 'full', label: 'Full resolution' }, { id: 'reduce', label: 'Reduced copy (recommended)', primary: true }]);
    if (a === 'reduce') reduceTo = LIMITS.reduceMP;
    return a === 'reduce' || a === 'full';
  };

  if (sniff && sniff.width && sniff.height) {
    if (!(await check(sniff.width, sniff.height))) { setStatus(defaultHint()); return; }
  }

  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = url;
    if (img.decode) await img.decode();
    else await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) throw new Error('empty image');
    if (!(sniff && sniff.width) && !(await check(w, h))) { setStatus(defaultHint()); return; }

    let k = 1;
    if (reduceTo) k = Math.min(1, Math.sqrt(reduceTo * 1e6 / (w * h)), LIMITS.hardSide / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
    const canvas = document.createElement('canvas');
    canvas.width = cw; canvas.height = ch;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('canvas unavailable');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, cw, ch);

    // "keep points": same size as the previous image before its rotation -> same rotation, same points
    const prevRot = S.rotation, odd = prevRot % 2 === 1;
    const keep = S.keepPoints && !!S.src && S.corners.length > 0 && (odd ? S.srcH : S.srcW) === cw && (odd ? S.srcW : S.srcH) === ch;
    S.file = file; S.fileName = file.name || 'image'; S.fileSize = file.size; S.fileType = (sniff && sniff.type) || (file.type || '').replace('image/', '') || '?';
    S.exif = exif;
    S.src = canvas; S.srcW = cw; S.srcH = ch; S.origW = w; S.origH = h; S.reduced = k; S.rotation = 0;
    S.srcVersion++;
    if (keep) for (let i = 0; i < prevRot; i++) applyRotation(1);
    if (!keep) { S.corners = []; S.mids = null; S.midsOn = false; S.selected = -1; S.aspectSrc = 'auto'; S.outWAuto = true; }
    S.undo.length = 0; S.redo.length = 0; S.hover = -1;
    S.baseName = S.fileName.replace(/\.[^.\\/]+$/, '') || 'image'; S.baseNameAuto = true;
    srcView.setContent(0, 0, S.srcW, S.srcH); srcView.fit();
    outView.auto = true;
    $('#srcEmpty').style.display = 'none';
    changed();
    setStatus(defaultHint());
    if (sniff && (sniff.type === 'heic')) setStatus('HEIC decoded by this browser – colours may differ.', 'ok');
  } catch (e) {
    const t = sniff && sniff.type;
    setStatus('Could not open "' + file.name + '"' + (t === 'heic' || t === 'tiff' ? ' – ' + t.toUpperCase() + ' images are not supported by this browser. Convert it to JPG or PNG first.' : ' – the browser cannot decode this file.'), 'err', true);
  } finally {
    URL.revokeObjectURL(url);
    img.src = '';
  }
}

function pickFile() { const inp = $('#fileInput'); inp.value = ''; inp.click(); }

// ---- rotation ------------------------------------------------------------------
/** Rotates the working canvas by 90 degrees (dir 1 = clockwise). Points are not touched. */
function applyRotation(dir) {
  const w = S.srcW, h = S.srcH;
  const c = document.createElement('canvas');
  c.width = h; c.height = w;
  const g = c.getContext('2d');
  if (dir > 0) { g.translate(h, 0); g.rotate(Math.PI / 2); } else { g.translate(0, w); g.rotate(-Math.PI / 2); }
  g.drawImage(S.src, 0, 0);
  S.src = c; S.srcW = h; S.srcH = w;
  const t = S.origW; S.origW = S.origH; S.origH = t;
  S.rotation = (S.rotation + (dir > 0 ? 1 : 3)) % 4;
  S.srcVersion++;
}

function rotate(dir) {
  if (!S.src || S.busy) return;
  const w = S.srcW, h = S.srcH;
  if (S.corners.length === 4) {
    // rotate the coordinates and relabel so that point 1 is again the visual top-left
    const sh = dir > 0 ? 3 : 1;
    const rc = RQCore.rotatePoints(S.corners, w, h, dir), rm = S.mids ? RQCore.rotatePoints(S.mids, w, h, dir) : null;
    S.corners = [0, 1, 2, 3].map((i) => rc[(i + sh) % 4].map(round1));
    if (rm) S.mids = [0, 1, 2, 3].map((i) => rm[(i + sh) % 4].slice());
    // the result turns with the image: swap its width and height
    const oldH = Math.max(1, Math.round(S.outW / S.aspect));
    if (!S.outWAuto) S.outW = oldH;
    if (S.aspectSrc !== 'auto') { S.aspect = 1 / S.aspect; S.aspectSrc = 'manual'; }
  } else if (S.corners.length) {
    S.corners = []; S.mids = null; S.midsOn = false;
    setStatus('Points were removed by the rotation – rotate first, then place the corners.', 'err');
  }
  S.selected = -1; S.hover = -1;
  S.undo.length = 0; S.redo.length = 0;
  applyRotation(dir);
  srcView.setContent(0, 0, S.srcW, S.srcH); srcView.fit();
  outView.auto = true;
  changed();
}

// ---- image info ----------------------------------------------------------------
function exposureText(x) {
  if (!x) return '–';
  const parts = [];
  if (x.exposureTime) parts.push(x.exposureTime >= 0.4 ? (+x.exposureTime.toFixed(1)) + ' s' : '1/' + Math.round(1 / x.exposureTime) + ' s');
  if (x.fNumber) parts.push('f/' + (+x.fNumber.toFixed(1)));
  if (x.iso) parts.push('ISO ' + x.iso);
  if (x.focalLength) parts.push((+x.focalLength.toFixed(1)) + ' mm');
  return parts.length ? parts.join(' · ') : '–';
}
function cameraText(x) {
  if (!x) return '–';
  const make = x.make || '', model = x.model || '';
  const s = model.toLowerCase().startsWith(make.toLowerCase()) ? model : (make + ' ' + model).trim();
  return s || '–';
}
function resolutionText() {
  return fmtInt(S.origW) + ' × ' + fmtInt(S.origH) + ' px (' + (S.origW * S.origH / 1e6).toFixed(1) + ' MP)';
}
function syncInfo() {
  const has = !!S.src;
  const set = (id, v) => { const el = $(id); el.textContent = v; el.title = v; };
  set('#infName', has ? S.fileName : '–');
  set('#infRes', has ? resolutionText() : '–');
  set('#infSize', has ? RQIO.formatBytes(S.fileSize) + ' · ' + String(S.fileType).toUpperCase() : '–');
  const x = S.exif;
  set('#infDate', has && x && (x.dateTimeOriginal || x.dateTime) ? RQIO.formatExifDate(x.dateTimeOriginal || x.dateTime) : '–');
  set('#infCam', has ? cameraText(x) : '–');
  set('#infExp', has ? exposureText(x) : '–');
  const w = $('#infWarn');
  const notes = [];
  if (has && S.reduced < 1) notes.push('Working on a reduced copy: ' + fmtInt(S.srcW) + ' × ' + fmtInt(S.srcH) + ' px. Coordinates and export sizes refer to this copy.');
  if (has && S.rotation) notes.push('Rotated ' + (S.rotation * 90) + '° clockwise.');
  w.textContent = notes.join(' ');
  w.classList.toggle('show', notes.length > 0);
  $('#srcMeta').textContent = has ? S.fileName + '  ·  ' + fmtInt(S.srcW) + ' × ' + fmtInt(S.srcH) : '';
}

// ---- points table ----------------------------------------------------------------
const PT = { rows: [], editing: false };

function buildPointsTable() {
  const t = $('#ptTable');
  t.textContent = '';
  const th = (s) => { const d = document.createElement('div'); d.className = 'th'; d.textContent = s; t.appendChild(d); };
  th('Corner'); th('X'); th('Y');
  for (const s of ['Mid', 'X', 'Y']) { th(s); t.lastChild.classList.add('midcell'); }
  for (const idx of [0, 4, 1, 5, 2, 6, 3, 7]) {
    const mid = idx >= 4;
    const tag = document.createElement('div');
    tag.className = 'tag' + (mid ? ' mid midcell' : '');
    tag.innerHTML = '<i></i>' + (mid ? MID_NAMES[idx - 4] : (idx + 1) + ' ' + CORNER_NAMES[idx]);
    tag.title = mid ? 'Midpoint of the ' + MID_LONG[idx - 4] + ' edge' : 'Corner ' + (idx + 1) + ': ' + CORNER_LONG[idx] + ' – click to select, then use the arrow keys';
    tag.addEventListener('click', () => { if (getPoint(idx)) { S.selected = S.selected === idx ? -1 : idx; syncUI(); requestDraw(); } });
    t.appendChild(tag);
    const inputs = [0, 1].map((axis) => {
      const inp = document.createElement('input');
      inp.type = 'number'; inp.step = 'any'; inp.min = '0'; // 'any': the arrows step by exactly 1 px without snapping
      if (mid) inp.className = 'midcell';
      inp.title = (axis ? 'Y' : 'X') + ' coordinate in pixels – type a value or use the arrows';
      inp.addEventListener('focus', () => { PT.editing = false; if (getPoint(idx)) { S.selected = idx; syncUI(); requestDraw(); } });
      inp.addEventListener('input', () => {
        const p = getPoint(idx);
        const v = parseFloat(inp.value);
        if (!p || !isFinite(v)) return;
        if (!PT.editing) { pushUndo(); PT.editing = true; }
        if (axis) setPoint(idx, p[0], v); else setPoint(idx, v, p[1]);
        changed();
      });
      inp.addEventListener('change', () => { PT.editing = false; dropUndoIfSame(); syncUI(); });
      inp.addEventListener('blur', () => { PT.editing = false; syncPoints(true); });
      t.appendChild(inp);
      return inp;
    });
    PT.rows[idx] = { tag, x: inputs[0], y: inputs[1] };
  }
}

function syncPoints(force) {
  const act = document.activeElement;
  for (let idx = 0; idx < 8; idx++) {
    const r = PT.rows[idx], p = getPoint(idx);
    r.tag.classList.toggle('sel', S.selected === idx);
    r.tag.classList.toggle('unset', !p);
    for (const [inp, v, max] of [[r.x, p && p[0], S.srcW], [r.y, p && p[1], S.srcH]]) {
      inp.disabled = !p;
      inp.max = String(max || 0);
      if (force || act !== inp) inp.value = p ? String(round1(v)) : '';
    }
  }
  $('#ptTable').classList.toggle('mids', S.midsOn && !!S.mids);
  const n = S.corners.length;
  $('#ptCount').textContent = S.src ? '· ' + n + ' / 4' + (S.midsOn ? ' + 4' : '') : '';
  const chk = $('#chkMids');
  chk.checked = S.midsOn; chk.disabled = n !== 4;
  $('#lblMids').classList.toggle('off', n !== 4);
  $('#btnMidsReset').disabled = !S.midsOn;
  const w = $('#ptWarn');
  let msg = '';
  if (n === 4 && !S.mapping) msg = 'The four corners do not form a usable quadrilateral (points coincide or lie on one line).';
  else if (n === 4 && S.quad && (S.quad.selfIntersecting || !S.quad.convex)) msg = 'The quadrilateral is twisted or not convex. Place the corners in the order top-left, top-right, bottom-right, bottom-left.';
  else if (n === 4 && S.quad && !S.quad.clockwise) msg = 'The corners run counter-clockwise, so the result will be mirrored. Expected order: top-left, top-right, bottom-right, bottom-left.';
  w.textContent = msg;
  w.classList.toggle('show', !!msg);
}

// ---- correction + export panels ---------------------------------------------------
function setVal(inp, v) { if (document.activeElement !== inp) inp.value = v; }
function segSet(id, v) { $$('#' + id + ' button').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); }

function fileNames() {
  const b = (S.baseName || 'image').replace(/[\\/:*?"<>|]+/g, '_');
  const mainExt = S.format === 'png' ? ['png'] : S.format === 'both' ? ['jpg', 'png'] : ['jpg'];
  return {
    rect: mainExt.map((e) => b + '_rectified.' + e),
    cmp: b + '_comparison.' + (S.format === 'png' ? 'png' : 'jpg'),
    pdf: b + '_comparison.pdf',
  };
}

function syncPanels() {
  const has4 = !!S.mapping;
  const geo = outGeom();
  setVal($('#inAspect'), (Math.round(S.aspect * 10000) / 10000).toString());
  $('#btnAspAuto').classList.toggle('on', S.aspectSrc === 'auto');
  $('#btnAspEst').classList.toggle('on', S.aspectSrc === 'estimate');
  $('#btnAspEst').disabled = !has4;
  if (S.aspectSrc !== 'preset') $('#selAspect').value = '';
  segSet('segOutside', S.outside);
  setVal($('#inMargin'), String(S.margin));
  $('#inMargin').disabled = S.outside !== 'show';
  $('#selInterp').value = S.interp;

  setVal($('#inWidth'), String(S.outW));
  $('#inHeight').value = String(geo.rectH);
  $('#btnWAuto').classList.toggle('on', S.outWAuto);
  $$('#wPresets button').forEach((b) => b.classList.toggle('on', !S.outWAuto && +b.dataset.w === S.outW));
  const mp = geo.totalW * geo.totalH / 1e6;
  const tot = $('#outTotal');
  let txt = fmtInt(geo.totalW) + ' × ' + fmtInt(geo.totalH) + ' px\n' + mp.toFixed(1) + ' MP';
  if (S.outside === 'show' && S.margin > 0) txt += ' incl. margin';
  const mw = $('#marginWarn'), lim = marginLimited();
  mw.textContent = lim ? 'Limited by the photo edge: ' + marginText() : '';
  mw.classList.toggle('show', lim);
  tot.textContent = txt;
  tot.style.color = (mp > LIMITS.maxOutMP || Math.max(geo.totalW, geo.totalH) > LIMITS.maxOutSide) ? 'var(--danger)' : '';
  segSet('segFormat', S.format);
  setVal($('#inQuality'), String(S.quality));
  const jpg = S.format !== 'png';
  $('#inQuality').disabled = !jpg; $('#lblQ').style.opacity = jpg ? '' : '.45';
  $('#chkExif').checked = S.keepExif; $('#chkExif').disabled = !jpg || !S.exif;
  $('#lblExif').classList.toggle('off', !jpg || !S.exif);
  $('#chkSaveRect').checked = S.saveRect; $('#chkSaveCmp').checked = S.saveCmp; $('#chkSaveCmpPdf').checked = S.saveCmpPdf;
  $('#chkKeep').checked = S.keepPoints;
  setVal($('#inBase'), S.baseName);
  const fn = fileNames();
  $('#nmRect').textContent = S.src ? '· ' + fn.rect.map((n) => n.slice(n.lastIndexOf('_'))).join(' + ') : '';
  $('#nmCmp').textContent = S.src ? '· ' + fn.cmp.slice(fn.cmp.lastIndexOf('_')) : '';
  $('#nmPdf').textContent = S.src ? '· ' + fn.pdf.slice(fn.pdf.lastIndexOf('_')) : '';
  $('#btnExport').disabled = !has4 || S.busy || !(S.saveRect || S.saveCmp || S.saveCmpPdf);
  $('#outMeta').textContent = has4 ? fmtInt(geo.totalW) + ' × ' + fmtInt(geo.totalH) + '  ·  ' + correctionLabel() : '';
  if (!has4) {
    $('#outEmptyTitle').textContent = S.src ? 'Corner ' + Math.min(4, S.corners.length + 1) + ' of 4' : 'No preview yet';
  }
}

function syncUI() {
  syncInfo();
  syncPoints(false);
  syncPanels();
  const has = !!S.src;
  $('#btnUndo').disabled = !S.undo.length;
  $('#btnRedo').disabled = !S.redo.length;
  $('#btnResetPts').disabled = !S.corners.length;
  $('#btnResetAll').disabled = !has;
  for (const id of ['#btnRotL', '#btnRotR', '#btnSrcFit', '#btnSrc100', '#btnSrcIn', '#btnSrcOut']) $(id).disabled = !has;
  for (const id of ['#btnOutFit', '#btnOut100', '#btnOutIn', '#btnOutOut']) $(id).disabled = !S.mapping;
  if (!$('#stMsg').classList.contains('err') && !$('#stMsg').classList.contains('ok') && !S.busy) $('#stMsg').textContent = defaultHint();
}

function applyTheme() {
  document.documentElement.dataset.theme = S.theme;
  $('#btnTheme use').setAttribute('href', S.theme === 'dark' ? '#i-sun' : '#i-moon');
}
function applyLayout() {
  const stacked = S.layout === 'rows';
  $('#panes').classList.toggle('stacked', stacked);
  $('#btnLayout use').setAttribute('href', stacked ? '#i-cols' : '#i-rows');
  $('#paneSrc').style.flex = S.split + ' 1 0';
  $('#paneOut').style.flex = (1 - S.split) + ' 1 0';
}

function resetPoints() {
  if (!S.corners.length) return;
  pushUndo();
  S.corners = []; S.mids = null; S.midsOn = false; S.selected = -1;
  changed();
}

async function resetAll() {
  if (!S.src || S.busy) return;
  while (S.rotation) rotate(-1);
  S.corners = []; S.mids = null; S.midsOn = false; S.selected = -1;
  S.undo.length = 0; S.redo.length = 0;
  S.aspectSrc = 'auto'; S.outside = 'crop'; S.margin = 5; S.interp = 'bicubic';
  S.outWAuto = true;
  srcView.fit(); outView.auto = true;
  savePrefs();
  changed();
  setStatus('Everything was reset.', 'ok');
}

function showWelcome() {
  $('#chkNoWelcome').checked = !S.welcome;
  $('#dlgWelcome').showModal();
}

// ---- wiring --------------------------------------------------------------------
function initUI() {
  $('#appVer').textContent = 'v' + APP.version;
  $('#aboutVer').textContent = 'v' + APP.version;
  $('#aboutAuthor').textContent = APP.author;
  $('#aboutYear').textContent = String(new Date().getFullYear());
  $('#aboutRepo').href = APP.repoUrl;
  $('#aboutDonate').href = APP.donateUrl;
  $('#btnDonate').href = APP.donateUrl;

  buildPointsTable();

  $('#btnOpen').addEventListener('click', pickFile);
  $('#btnOpen2').addEventListener('click', pickFile);
  $('#fileInput').addEventListener('change', (e) => { if (e.target.files[0]) openFile(e.target.files[0]); });
  $('#btnUndo').addEventListener('click', undo);
  $('#btnRedo').addEventListener('click', redo);
  $('#btnResetPts').addEventListener('click', resetPoints);
  $('#btnResetAll').addEventListener('click', resetAll);
  $('#btnRotL').addEventListener('click', () => rotate(-1));
  $('#btnRotR').addEventListener('click', () => rotate(1));
  $('#btnTheme').addEventListener('click', () => { S.theme = S.theme === 'dark' ? 'light' : 'dark'; applyTheme(); savePrefs(); requestDraw(); });
  $('#btnLayout').addEventListener('click', () => { S.layout = S.layout === 'rows' ? 'cols' : 'rows'; applyLayout(); savePrefs(); });
  $('#btnHelp').addEventListener('click', () => $('#dlgHelp').showModal());
  // Help pictures: a click enlarges them, another click (or closing the Help) shrinks them again
  $$('#dlgHelp figure.shot img').forEach((im) => im.addEventListener('click', () => im.classList.toggle('big')));
  $('#dlgHelp').addEventListener('close', () => $$('#dlgHelp img.big').forEach((im) => im.classList.remove('big')));
  $('#btnAbout').addEventListener('click', () => $('#dlgAbout').showModal());
  $('#chkNoWelcome').addEventListener('change', (e) => { S.welcome = !e.target.checked; savePrefs(); });
  $('#btnWelHelp').addEventListener('click', () => { $('#dlgWelcome').close(); $('#dlgHelp').showModal(); });
  $('#btnShowWelcome').addEventListener('click', () => { $('#dlgHelp').close(); showWelcome(); });
  $$('dialog [data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  $$('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d && d.id !== 'dlgMsg') d.close(); }));
  $$('#dlgHelp .toc a').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); const t = $(a.getAttribute('href')); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); }));

  // points panel
  $('#chkMids').addEventListener('change', (e) => {
    const ok = setMidsOn(e.target.checked);
    changed();
    if (ok) setStatus(defaultHint()); else setStatus('Midpoints need four corners that form a proper quadrilateral.', 'err');
  });
  $('#btnMidsReset').addEventListener('click', () => {
    const m = S.midsOn ? defaultMids() : null;
    if (!m) return;
    pushUndo(); S.mids = m; dropUndoIfSame(); changed();
  });
  $('#chkKeep').addEventListener('change', (e) => { S.keepPoints = e.target.checked; savePrefs(); });

  // correction panel
  $('#inAspect').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    if (isFinite(v) && v > 0) { S.aspect = clamp(v, 0.05, 20); S.aspectSrc = 'manual'; changed(); }
  });
  $('#inAspect').addEventListener('blur', () => syncPanels());
  $('#btnAspAuto').addEventListener('click', () => { S.aspectSrc = 'auto'; changed(); });
  $('#btnAspEst').addEventListener('click', () => {
    if (S.corners.length !== 4) return;
    const a = RQCore.estimateAspect(S.corners, S.srcW, S.srcH);
    if (a && isFinite(a)) { S.aspect = clamp(a, 0.05, 20); S.aspectSrc = 'estimate'; changed(); }
    else setStatus('The proportions could not be estimated from these points.', 'err');
  });
  $('#selAspect').addEventListener('change', (e) => {
    const v = parseFloat(e.target.value);
    if (isFinite(v)) { S.aspect = v; S.aspectSrc = 'preset'; changed(); }
  });
  $('#segOutside').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    S.outside = b.dataset.v; outView.auto = true; savePrefs(); changed();
  });
  $('#inMargin').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    if (isFinite(v)) { S.margin = clamp(Math.round(v * 10) / 10, 0, 300); outView.auto = true; savePrefs(); changed(); }
  });
  $('#selInterp').addEventListener('change', (e) => { S.interp = e.target.value; savePrefs(); changed(); });

  // export panel
  $('#inWidth').addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    if (isFinite(v) && v >= 16) { S.outW = clamp(v, 16, LIMITS.maxOutSide); S.outWAuto = false; changed(); }
  });
  $('#inWidth').addEventListener('blur', () => syncPanels());
  $('#btnWAuto').addEventListener('click', () => { S.outWAuto = true; changed(); });
  $('#wPresets').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    S.outW = +b.dataset.w; S.outWAuto = false; changed();
  });
  $('#segFormat').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    S.format = b.dataset.v; savePrefs(); changed();
  });
  $('#inQuality').addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    if (isFinite(v)) { S.quality = clamp(v, 30, 100); savePrefs(); }
  });
  $('#inQuality').addEventListener('blur', () => syncPanels());
  const bindChk = (id, key) => $(id).addEventListener('change', (e) => { S[key] = e.target.checked; savePrefs(); syncUI(); });
  bindChk('#chkExif', 'keepExif'); bindChk('#chkSaveRect', 'saveRect'); bindChk('#chkSaveCmp', 'saveCmp'); bindChk('#chkSaveCmpPdf', 'saveCmpPdf');
  $('#inBase').addEventListener('input', (e) => { S.baseName = e.target.value.trim(); S.baseNameAuto = false; syncPanels(); });
  $('#btnExport').addEventListener('click', () => runExport());
  $('#btnCancel').addEventListener('click', () => cancelExport());

  // splitter
  const sp = $('#splitter');
  sp.addEventListener('pointerdown', (e) => {
    e.preventDefault(); capturePointer(sp, e); sp.classList.add('drag');
    const move = (ev) => {
      const r = $('#panes').getBoundingClientRect();
      S.split = clamp(S.layout === 'rows' ? (ev.clientY - r.top) / r.height : (ev.clientX - r.left) / r.width, 0.15, 0.85);
      applyLayout();
    };
    const up = () => { sp.classList.remove('drag'); sp.removeEventListener('pointermove', move); sp.removeEventListener('pointerup', up); savePrefs(); };
    sp.addEventListener('pointermove', move); sp.addEventListener('pointerup', up);
  });

  // drag & drop, paste
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) { dragDepth++; document.body.classList.add('dragover'); e.preventDefault(); } });
  window.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault(); });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragover'); });
  window.addEventListener('drop', (e) => {
    dragDepth = 0; document.body.classList.remove('dragover');
    if (!e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault();
    openFile(e.dataTransfer.files[0]);
  });
  window.addEventListener('paste', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    const items = e.clipboardData ? Array.from(e.clipboardData.files || []) : [];
    const f = items.find((x) => /^image\//.test(x.type));
    if (f) { e.preventDefault(); openFile(f.name ? f : new File([f], 'pasted-image.png', { type: f.type })); }
  });

  // keyboard
  const nudge = { t: 0, sel: -1, len: -1 };
  window.addEventListener('keydown', (e) => {
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') && t.type !== 'checkbox';
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const modal = !!document.querySelector('dialog[open]');
    if (e.key === 'F1') { e.preventDefault(); if (!modal && !S.busy) $('#dlgHelp').showModal(); return; }
    if (ctrl && key === 'o') { e.preventDefault(); if (!modal && !S.busy) pickFile(); return; }
    if (modal || S.busy) return;
    if (typing) return;
    if (ctrl && key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
    if (ctrl && (key === 'y' || (key === 'z' && e.shiftKey))) { e.preventDefault(); redo(); return; }
    if (ctrl || !S.src) return;
    if (key === 'f') { srcView.fit(); outView.fit(); requestDraw(); return; }
    if (key === '1') { srcView.setScaleCentered(1); requestDraw(); return; }
    if (key === 'escape') { S.selected = -1; syncUI(); requestDraw(); return; }
    const dir = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
    if (dir && S.selected >= 0) {
      const p = getPoint(S.selected);
      if (!p) return;
      e.preventDefault();
      const step = e.altKey ? 0.1 : e.shiftKey ? 10 : 1;
      const now = performance.now();
      if (now - nudge.t > 900 || nudge.sel !== S.selected || nudge.len !== S.undo.length) pushUndo();
      nudge.t = now; nudge.sel = S.selected; nudge.len = S.undo.length;
      setPoint(S.selected, p[0] + dir[0] * step, p[1] + dir[1] * step);
      changed();
    }
  });
}
