// ---------------------------------------------------------------------------
// Export: full-resolution warp in a Web Worker, encoding, comparison sheet, PDF
// ---------------------------------------------------------------------------
const EX = { worker: null, cancelled: false, abort: null, url: '', dir: null, choosing: false, toldDownloads: false };

const WORKER_HANDLER = `
self.onmessage = function (e) {
  var j = e.data;
  var strip = Math.max(4, Math.floor(300000 / (j.outW * j.ss * j.ss)));
  try {
    for (var r = 0; r < j.outH; r += strip) {
      var end = Math.min(j.outH, r + strip);
      j.rowStart = r; j.rowEnd = end;
      var rows = RQCore.render(j);
      self.postMessage({ type: 'rows', rowStart: r, rowEnd: end, buf: rows.buffer }, [rows.buffer]);
    }
    self.postMessage({ type: 'done' });
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};`;

function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

/** Source pixels per output pixel (worst axis) – decides supersampling. */
function downscaleRatio(geo) {
  const c = S.corners;
  const rx = Math.max(dist(c[0], c[1]), dist(c[3], c[2])) / geo.rectW;
  const ry = Math.max(dist(c[0], c[3]), dist(c[1], c[2])) / geo.rectH;
  return Math.max(rx, ry);
}

/** Builds a render job. Called again if the worker could not start (its source buffer is transferred). */
function makeJob(geo) {
  const ratio = downscaleRatio(geo);
  let srcCanvas = S.src, k = 1;
  if (ratio > 4) { // pre-shrink so that 4x supersampling is enough
    k = Math.max(4 / ratio, 16 / Math.max(S.srcW, S.srcH));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(S.srcW * k)); c.height = Math.max(1, Math.round(S.srcH * k));
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(S.src, 0, 0, c.width, c.height);
    srcCanvas = c;
  }
  const g = srcCanvas.getContext('2d');
  const id = g.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
  const ss = clamp(Math.ceil(Math.min(ratio, 4) - 0.15), 1, 4);
  return {
    src: { data: id.data, width: id.width, height: id.height },
    corners: S.corners.map((p) => p.slice()),
    mids: S.midsOn && S.mids ? S.mids.map((p) => p.slice()) : null,
    outW: geo.totalW, outH: geo.totalH,
    u0: geo.u0, v0: geo.v0, u1: geo.u1, v1: geo.v1,
    rowStart: 0, rowEnd: geo.totalH,
    interp: S.interp, ss, edge: 'clamp', bg: [255, 255, 255, 255],
    srcScaleX: srcCanvas.width / S.srcW, srcScaleY: srcCanvas.height / S.srcH,
  };
}

function renderWarp(geo, onProgress) {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = geo.totalW; canvas.height = geo.totalH;
    const g = canvas.getContext('2d');
    if (!g || canvas.width !== geo.totalW) { reject(new Error('The browser cannot create an image of this size.')); return; }
    let job;
    try { job = makeJob(geo); } catch (e) { reject(new Error('Not enough memory to read the source image.')); return; }
    const info = { ss: job.ss };
    const put = (rowStart, rowEnd, buf) => {
      g.putImageData(new ImageData(new Uint8ClampedArray(buf), job.outW, rowEnd - rowStart), 0, rowStart);
      onProgress(rowEnd / job.outH);
    };
    EX.abort = () => reject(new Error('cancelled'));

    const mainThread = async () => {
      try {
        if (job.src.data.byteLength === 0) job = makeJob(geo);
        const strip = Math.max(4, Math.floor(150000 / (job.outW * job.ss * job.ss)));
        for (let r = 0; r < job.outH; r += strip) {
          if (EX.cancelled) throw new Error('cancelled');
          const end = Math.min(job.outH, r + strip);
          job.rowStart = r; job.rowEnd = end;
          const rows = RQCore.render(job);
          put(r, end, rows.buffer);
          await sleep(0);
        }
        resolve({ canvas, info });
      } catch (e) { reject(e); }
    };

    let worker = null, url = '';
    try {
      url = URL.createObjectURL(new Blob([$('#rq-core').textContent, '\n', WORKER_HANDLER], { type: 'text/javascript' }));
      worker = new Worker(url);
    } catch (e) { worker = null; }
    if (!worker) { mainThread(); return; }
    EX.worker = worker; EX.url = url;
    let gotRows = false;
    const finish = () => { worker.terminate(); EX.worker = null; URL.revokeObjectURL(url); EX.url = ''; };
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'rows') { gotRows = true; put(m.rowStart, m.rowEnd, m.buf); }
      else if (m.type === 'done') { finish(); resolve({ canvas, info }); }
      else if (m.type === 'error') { finish(); reject(new Error(m.message)); }
    };
    worker.onerror = (e) => {
      if (e && e.preventDefault) e.preventDefault();
      finish();
      if (gotRows) reject(new Error('The background renderer stopped unexpectedly.'));
      else mainThread(); // worker could not start (e.g. blocked by the browser) – render on the main thread
    };
    worker.postMessage(job, [job.src.data.buffer]);
  });
}

function cancelExport() {
  if (!S.busy) return;
  EX.cancelled = true;
  if (EX.worker) { EX.worker.terminate(); EX.worker = null; }
  if (EX.url) { URL.revokeObjectURL(EX.url); EX.url = ''; }
  if (EX.abort) EX.abort();
}

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The browser could not encode the image (it may be too large).'))), type, quality);
  });
}

function flattened(canvas, color) {
  const c = document.createElement('canvas');
  c.width = canvas.width; c.height = canvas.height;
  const g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(canvas, 0, 0);
  return c;
}

async function jpegWithExif(blob, w, h) {
  if (!S.keepExif || !S.exif) return blob;
  try {
    const meta = Object.assign({}, S.exif, { software: APP.name + ' ' + APP.version, pixelXDimension: w, pixelYDimension: h });
    const seg = RQIO.buildExifSegment(meta);
    const out = RQIO.insertExif(new Uint8Array(await blob.arrayBuffer()), seg);
    return new Blob([out], { type: 'image/jpeg' });
  } catch (e) { return blob; }
}

// ---- comparison sheet ----------------------------------------------------------
function comparisonData(geo, ss) {
  const x = S.exif;
  const src = [
    ['File', S.fileName],
    ['Type, size', String(S.fileType).toUpperCase() + ', ' + RQIO.formatBytes(S.fileSize)],
    ['Resolution', resolutionText()],
    ['Taken', x && (x.dateTimeOriginal || x.dateTime) ? RQIO.formatExifDate(x.dateTimeOriginal || x.dateTime) : '–'],
    ['Camera', cameraText(x)],
    ['Exposure', exposureText(x)],
  ];
  if (S.rotation) src.push(['Rotation', (S.rotation * 90) + '° clockwise']);
  if (S.reduced < 1) src.push(['Working copy', fmtInt(S.srcW) + ' × ' + fmtInt(S.srcH) + ' px']);

  const pts = S.corners.map((p, i) => [(i + 1) + ' ' + CORNER_LONG[i], fmt1(p[0]) + ', ' + fmt1(p[1])]);
  if (S.midsOn && S.mids) S.mids.forEach((p, j) => pts.push(['mid ' + MID_LONG[j], fmt1(p[0]) + ', ' + fmt1(p[1])]));

  const aspSrc = { auto: 'auto', manual: 'manual', estimate: 'estimated', preset: 'preset' }[S.aspectSrc];
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const fmtName = S.format === 'both' ? 'JPG (quality ' + S.quality + ') + PNG' : S.format === 'jpg' ? 'JPG, quality ' + S.quality : 'PNG';
  const cor = [
    ['Method', correctionLabel()],
    ['Aspect ratio', (Math.round(S.aspect * 10000) / 10000) + ' : 1 (' + aspSrc + ')'],
    ['Outside area', S.outside === 'crop' ? 'cropped' : 'margin ' + marginText()],
    ['Resampling', S.interp + (ss > 1 ? ', ' + ss + '× supersampling' : '')],
    ['Output', fmtInt(geo.totalW) + ' × ' + fmtInt(geo.totalH) + ' px'],
    ['Format', fmtName],
    ['Processed', now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes())],
    ['Software', APP.name + ' ' + APP.version],
  ];
  return [['Source image', src], ['Marked points (px)', pts], ['Correction and output', cor]];
}

function buildComparison(rectCanvas, geo, ss) {
  const CW = 2000, M = 44, IW = CW - 2 * M, MAXH = 1250;
  const fit = (w, h) => { const k = Math.min(IW / w, MAXH / h); return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), k]; };
  const [ow, oh, ok] = fit(S.srcW, S.srcH);
  const [rw, rh] = fit(rectCanvas.width, rectCanvas.height);
  const cols = comparisonData(geo, ss);
  const rows = Math.max.apply(null, cols.map((c) => c[1].length));
  const LH = 34, TITLE = 78, CAP = 44, GAP = 30, HEAD = 46, FOOT = 40;
  const H = M + TITLE + CAP + oh + GAP + CAP + rh + GAP + HEAD + rows * LH + FOOT + M / 2;

  const cv = document.createElement('canvas');
  cv.width = CW; cv.height = Math.round(H);
  const g = cv.getContext('2d');
  const FONT = 'system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  g.textBaseline = 'alphabetic';

  const ellipsis = (text, maxW) => {
    text = String(text);
    if (g.measureText(text).width <= maxW) return text;
    let lo = 0, hi = text.length;
    while (lo < hi) { // middle ellipsis
      const mid = (lo + hi + 1) >> 1;
      const t = text.slice(0, Math.ceil(mid / 2)) + '…' + text.slice(text.length - Math.floor(mid / 2));
      if (g.measureText(t).width <= maxW) lo = mid; else hi = mid - 1;
    }
    return text.slice(0, Math.ceil(lo / 2)) + '…' + text.slice(text.length - Math.floor(lo / 2));
  };

  let y = M;
  g.fillStyle = '#111'; g.font = '700 40px ' + FONT; g.textAlign = 'left';
  g.fillText(APP.name + ' – comparison sheet', M, y + 42);
  const titleW = g.measureText(APP.name + ' – comparison sheet').width;
  g.fillStyle = '#555'; g.font = '400 26px ' + FONT; g.textAlign = 'right';
  g.fillText(ellipsis(S.fileName, IW - titleW - 60), CW - M, y + 42);
  g.fillStyle = '#0d8a6e'; g.fillRect(M, y + 58, IW, 3);
  y += TITLE;

  const caption = (label, detail) => {
    g.textAlign = 'left';
    g.fillStyle = '#111'; g.font = '700 26px ' + FONT; g.fillText(label, M, y + 30);
    const lw = g.measureText(label).width;
    g.fillStyle = '#555'; g.font = '400 24px ' + FONT; g.fillText(detail, M + lw + 16, y + 30);
    y += CAP;
  };
  const frame = (x, yy, w, h) => { g.strokeStyle = '#9aa1ab'; g.lineWidth = 2; g.strokeRect(x - 1, yy - 1, w + 2, h + 2); };

  caption('Original', fmtInt(S.srcW) + ' × ' + fmtInt(S.srcH) + ' px, marked points');
  const ox = M + Math.round((IW - ow) / 2);
  g.imageSmoothingQuality = 'high';
  g.drawImage(S.src, ox, y, ow, oh);
  const sel = S.selected, hov = S.hover; S.selected = -1; S.hover = -1;
  g.save(); g.beginPath(); g.rect(ox, y, ow, oh); g.clip();
  drawOverlay(g, (px, py) => [ox + px * ok, y + py * ok], 1.7, { labels: 'short', bounds: [ox, y, ox + ow, y + oh] });
  g.restore();
  S.selected = sel; S.hover = hov;
  frame(ox, y, ow, oh);
  y += oh + GAP;

  caption('Corrected', fmtInt(geo.totalW) + ' × ' + fmtInt(geo.totalH) + ' px, ' + correctionLabel().toLowerCase());
  const rx = M + Math.round((IW - rw) / 2);
  g.fillStyle = '#fff'; g.fillRect(rx, y, rw, rh);
  g.drawImage(rectCanvas, rx, y, rw, rh);
  frame(rx, y, rw, rh);
  y += rh + GAP;

  const colW = IW / 3, keyW = 180;
  cols.forEach((col, ci) => {
    const x = M + ci * colW;
    g.textAlign = 'left';
    g.fillStyle = '#0d6f5a'; g.font = '700 25px ' + FONT; g.fillText(col[0], x, y + 28);
    g.fillStyle = '#c9ced6'; g.fillRect(x, y + 38, colW - 24, 1.5);
    col[1].forEach((kv, ri) => {
      const yy = y + HEAD + ri * LH + 24;
      g.fillStyle = '#666'; g.font = '400 23px ' + FONT; g.fillText(kv[0], x, yy);
      g.fillStyle = '#111'; g.font = '500 23px ' + FONT; g.fillText(ellipsis(kv[1], colW - keyW - 28), x + keyW, yy);
    });
  });
  y += HEAD + rows * LH;
  g.fillStyle = '#888'; g.font = '400 20px ' + FONT; g.textAlign = 'right';
  g.fillText('Generated with ' + APP.name + ' v' + APP.version, CW - M, y + FOOT - 8);
  return cv;
}

// ---- producing and saving files ---------------------------------------------------
/** Renders everything that is ticked in the Export panel. Returns [{name, blob}]. */
async function produceFiles(onProgress) {
  const geo = outGeom();
  const names = fileNames();
  const wantJpg = S.format !== 'png', wantPng = S.format !== 'jpg';
  const live = (v) => { if (EX.cancelled) throw new Error('cancelled'); return v; };
  const { canvas, info } = live(await renderWarp(geo, (p) => onProgress(p * 0.85)));
  const files = [];
  if (S.saveRect) {
    if (wantJpg) {
      // JPG has no transparency: put images that may have some on white
      const c = /^jpe?g$/i.test(S.fileType) ? canvas : flattened(canvas, '#fff');
      const raw = live(await canvasBlob(c, 'image/jpeg', S.quality / 100));
      files.push({ name: names.rect[0], blob: live(await jpegWithExif(raw, canvas.width, canvas.height)) });
    }
    if (wantPng) files.push({ name: names.rect[names.rect.length - 1], blob: live(await canvasBlob(canvas, 'image/png')) });
  }
  onProgress(0.9);
  if (S.saveCmp || S.saveCmpPdf) {
    const cmp = buildComparison(canvas, geo, info.ss);
    if (S.saveCmp) {
      const blob = S.format === 'png' ? await canvasBlob(cmp, 'image/png') : await canvasBlob(cmp, 'image/jpeg', Math.max(0.9, S.quality / 100));
      files.push({ name: names.cmp, blob: live(blob) });
    }
    if (S.saveCmpPdf) {
      const jpeg = new Uint8Array(await live(await canvasBlob(cmp, 'image/jpeg', 0.92)).arrayBuffer());
      const land = cmp.width > cmp.height;
      const pdf = RQIO.buildPdf({
        jpeg, imgW: cmp.width, imgH: cmp.height,
        pageW: land ? 841.89 : 595.28, pageH: land ? 595.28 : 841.89, margin: 24,
        title: (S.baseName || 'image') + ' – comparison', creator: APP.name + ' ' + APP.version, producer: APP.name + ' ' + APP.version, date: new Date(),
      });
      if (!pdf) throw new Error('The PDF could not be created.');
      files.push({ name: names.pdf, blob: new Blob([pdf], { type: 'application/pdf' }) });
    }
  }
  live();
  onProgress(1);
  return files;
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

// ---- where to save ---------------------------------------------------------------
function plannedNames() {
  const n = fileNames();
  return [].concat(S.saveRect ? n.rect : [], S.saveCmp ? [n.cmp] : [], S.saveCmpPdf ? [n.pdf] : []);
}
function numbered(name, n) { return n < 2 ? name : name.replace(/(\.[^.]+)$/, ' (' + n + ')$1'); }

async function existsIn(dir, name) {
  try { await dir.getFileHandle(name); return true; }
  catch (e) { return !!e && e.name === 'TypeMismatchError'; } // a folder of that name also blocks it
}

/**
 * Asks for the target folder. Returns null if the user cancelled, otherwise { dir, rename }.
 * dir is null when the browser has no folder picker (Firefox, Safari): files then go to the download folder.
 */
async function chooseTarget() {
  const same = (name) => name;
  if (window.showDirectoryPicker) {
    let dir = null;
    try {
      dir = await window.showDirectoryPicker({ id: 'rectiquadcrop', mode: 'readwrite', startIn: EX.dir || 'pictures' });
    } catch (e) {
      if (e && e.name === 'AbortError') return null;
      console.warn('RectiQuadCrop: folder picker unavailable –', e); // e.g. embedded in another page
    }
    if (dir) {
      EX.dir = dir;
      const names = plannedNames(), taken = [];
      for (const n of names) if (await existsIn(dir, n)) taken.push(n);
      if (!taken.length) return { dir, rename: same };
      const a = await askDialog('Files already exist', '<p>The folder <b>' + escapeHtml(dir.name) + '</b> already contains:</p><ul>' + taken.map((n) => '<li>' + escapeHtml(n) + '</li>').join('') + '</ul>',
        [{ id: 'cancel', label: 'Cancel' }, { id: 'over', label: 'Overwrite' }, { id: 'both', label: 'Keep both', primary: true }]);
      if (a === 'over') return { dir, rename: same };
      if (a !== 'both') return null;
      for (let k = 2; ; k++) {
        let free = true;
        for (const n of names) if (await existsIn(dir, numbered(n, k))) { free = false; break; }
        if (free) return { dir, rename: (name) => numbered(name, k) };
      }
    }
  }
  if (!EX.toldDownloads) {
    const a = await askDialog('Folder cannot be chosen here', '<p>This browser does not let a web page choose a folder. The files will be saved to your browser\'s download folder.</p><p class="hint">Chrome and Edge show a folder picker. In Firefox you can switch on "Always ask you where to save files" in the settings.</p>',
      [{ id: 'cancel', label: 'Cancel' }, { id: 'go', label: 'Save to downloads', primary: true }]);
    if (a !== 'go') return null;
    EX.toldDownloads = true;
  }
  return { dir: null, rename: same };
}

async function writeToDir(dir, name, blob) {
  const isNew = !(await existsIn(dir, name));
  let w = null;
  try {
    const fh = await dir.getFileHandle(name, { create: true });
    w = await fh.createWritable();
    await w.write(blob);
    await w.close();
  } catch (e) {
    try { if (w) await w.abort(); } catch (x) { /* already closed */ }
    try { if (isNew) await dir.removeEntry(name); } catch (x) { /* nothing was created */ }
    throw new Error('could not write "' + name + '" to the folder "' + dir.name + '" (' + ((e && e.message) || e) + ')');
  }
}

async function runExport() {
  if (S.busy || EX.choosing || !S.mapping) return;
  const geo = outGeom();
  const mp = geo.totalW * geo.totalH / 1e6;
  if (mp > LIMITS.maxOutMP || Math.max(geo.totalW, geo.totalH) > LIMITS.maxOutSide) {
    await askDialog('Output too large', '<p>The output would be ' + fmtInt(geo.totalW) + ' × ' + fmtInt(geo.totalH) + ' px (' + mp.toFixed(1) + ' megapixels). The limit is ' + fmtInt(LIMITS.maxOutSide) + ' px per side and ' + LIMITS.maxOutMP + ' megapixels.</p><p>Reduce the width or the margin.</p>', [{ id: 'ok', label: 'OK', primary: true }]);
    return;
  }
  if (mp > LIMITS.warnOutMP) {
    const a = await askDialog('Large output', '<p>The output will be ' + fmtInt(geo.totalW) + ' × ' + fmtInt(geo.totalH) + ' px (' + mp.toFixed(1) + ' megapixels). Rendering may take a while and needs a lot of memory.</p>', [{ id: 'cancel', label: 'Cancel' }, { id: 'go', label: 'Export anyway', primary: true }]);
    if (a !== 'go') return;
  }
  if (S.quad && (!S.quad.convex || S.quad.selfIntersecting)) {
    const a = await askDialog('Check the corners', '<p>The marked quadrilateral is twisted or not convex, so parts of the result will be empty or distorted.</p>', [{ id: 'cancel', label: 'Cancel' }, { id: 'go', label: 'Export anyway', primary: true }]);
    if (a !== 'go') return;
  }
  let target = null;
  EX.choosing = true;
  try { target = await chooseTarget(); } finally { EX.choosing = false; }
  if (!target) { setStatus('Export cancelled – nothing was saved.', 'err'); return; }
  S.busy = true; EX.cancelled = false;
  document.body.classList.add('busy');
  const prog = $('#exportProg');
  prog.value = 0;
  $('#exportBusy').classList.add('show');
  syncUI();
  setStatus('Rendering ' + fmtInt(geo.totalW) + ' × ' + fmtInt(geo.totalH) + ' px …', '', true);
  try {
    const files = await produceFiles((p) => { prog.value = p; });
    for (let i = 0; i < files.length; i++) {
      if (EX.cancelled) throw new Error('cancelled');
      files[i].name = target.rename(files[i].name);
      if (target.dir) { await writeToDir(target.dir, files[i].name, files[i].blob); continue; }
      downloadBlob(files[i].blob, files[i].name);
      if (i < files.length - 1) await sleep(400);
    }
    S.busy = false;
    setStatus('Saved to ' + (target.dir ? 'folder "' + target.dir.name + '"' : 'the download folder') + ': ' + files.map((f) => f.name + ' (' + RQIO.formatBytes(f.blob.size) + ')').join(', ') + '.', 'ok', true);
  } catch (e) {
    S.busy = false;
    if (EX.cancelled) setStatus('Export cancelled.', 'err');
    else { console.error(e); setStatus('Export failed: ' + ((e && e.message) || e), 'err', true); }
  } finally {
    S.busy = false; EX.abort = null;
    document.body.classList.remove('busy');
    $('#exportBusy').classList.remove('show');
    syncUI();
  }
}
