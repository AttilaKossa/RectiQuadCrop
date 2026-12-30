// Tests for src/core.js  -  run with: node tests/core.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';

const srcText = fs.readFileSync(new URL('../src/core.js', import.meta.url), 'utf8');
vm.runInThisContext(srcText, { filename: 'core.js' });
const RQ = globalThis.RQCore;

// ---------- helpers ----------
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS  ' + name); }
  catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + String(e && e.message).split('\n').join('\n      ')); }
}
function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function near(a, b, tol, msg) {
  assert.ok(Math.abs(a - b) <= tol, (msg || 'near') + ': ' + a + ' vs ' + b + ' (tol ' + tol + ')');
}
function nearPt(p, q, tol, msg) { near(p[0], q[0], tol, msg); near(p[1], q[1], tol, msg); }
function applyH(H, u, v) {
  const w = H[6] * u + H[7] * v + H[8];
  return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
}
function edgeCentres(c) { // plain halfway points, unlike the projective RQ.baseMidpoints
  return [0, 1, 2, 3].map(j => [(c[j][0] + c[(j + 1) & 3][0]) / 2, (c[j][1] + c[(j + 1) & 3][1]) / 2]);
}
const CORNER_UV = [[0, 0], [1, 0], [1, 1], [0, 1]];
const MID_UV = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];
function randomQuad(r, jitter) { // convex-ish quad around a 1000 x 700 rectangle at (200,150)
  const base = [[200, 150], [1200, 150], [1200, 850], [200, 850]];
  return base.map(p => [p[0] + (r() - 0.5) * jitter, p[1] + (r() - 0.5) * jitter]);
}
function randomMids(r, corners, jitter) {
  return edgeCentres(corners).map(p => [p[0] + (r() - 0.5) * jitter, p[1] + (r() - 0.5) * jitter]);
}
function randomImage(r, w, h, opaque) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i++) d[i] = (i & 3) === 3 && opaque ? 255 : Math.floor(r() * 256);
  return { data: d, width: w, height: h };
}
function fullRect(w, h) { return [[0, 0], [w, 0], [w, h], [0, h]]; }
function maxDiff(a, b) {
  assert.strictEqual(a.length, b.length, 'length');
  let m = 0;
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > m) m = d; }
  return m;
}

// ---------- environment ----------
test('script loads as a classic script, also in a bare context; no forbidden sequence', () => {
  assert.ok(RQ && typeof RQ.VERSION === 'string' && RQ.VERSION.length > 0);
  for (const k of ['solveHomography', 'baseMidpoints', 'makeMapping', 'sampleEdge', 'defaultAspect', 'defaultWidth',
    'estimateAspect', 'quadInfo', 'rotatePoints', 'render']) assert.strictEqual(typeof RQ[k], 'function', k);
  assert.ok(!/<\/script/i.test(srcText), 'contains the closing script tag sequence');
  assert.ok(/^\s*(\/\*[\s\S]*?\*\/\s*)?\(function \(\) \{\s*'use strict';/.test(srcText), 'IIFE + use strict');
  const sandbox = {};
  vm.runInNewContext(srcText, sandbox); // no window, no require, no process
  const H = sandbox.RQCore.solveHomography([[0, 0], [2, 0], [2, 1], [0, 1]]);
  assert.strictEqual(H.length, 9);
});

// ---------- homography ----------
test('homography reproduces the 4 corners', () => {
  const r = rng(1);
  for (let k = 0; k < 50; k++) {
    const c = randomQuad(r, 300);
    const H = RQ.solveHomography(c);
    assert.ok(H instanceof Float64Array && H.length === 9);
    assert.strictEqual(H[8], 1);
    for (let i = 0; i < 4; i++) nearPt(applyH(H, CORNER_UV[i][0], CORNER_UV[i][1]), c[i], 1e-8, 'corner ' + i);
  }
});

test('homography recovers a known projective matrix', () => {
  const H0 = [900, 60, 120, -40, 640, 80, 0.25, 0.1, 1];
  const c = CORNER_UV.map(q => applyH(H0, q[0], q[1]));
  const H = RQ.solveHomography(c);
  for (let i = 0; i < 9; i++) near(H[i], H0[i], 1e-9, 'H[' + i + ']');
  nearPt(applyH(H, 0.3, 0.7), applyH(H0, 0.3, 0.7), 1e-9);
  // affine case: last row must be exactly 0 0 1
  const A = RQ.solveHomography([[10, 20], [110, 40], [130, 240], [30, 220]]);
  near(A[6], 0, 1e-14); near(A[7], 0, 1e-14);
});

test('degenerate corners -> null', () => {
  assert.strictEqual(RQ.solveHomography([[0, 0], [1, 1], [2, 2], [0, 5]]), null, '3 collinear');
  assert.strictEqual(RQ.solveHomography([[0, 0], [0, 0], [5, 5], [0, 5]]), null, 'coincident');
  assert.strictEqual(RQ.solveHomography([[0, 0], [1, 0], [2, 0], [3, 0]]), null, 'all collinear');
  assert.strictEqual(RQ.solveHomography([[0, 0], [1, 0], [NaN, 1], [0, 1]]), null, 'NaN');
  assert.strictEqual(RQ.solveHomography(null), null, 'null');
  assert.strictEqual(RQ.baseMidpoints([[0, 0], [1, 1], [2, 2], [0, 5]]), null);
  assert.strictEqual(RQ.makeMapping({ corners: [[0, 0], [1, 1], [2, 2], [0, 5]] }), null);
  assert.strictEqual(RQ.makeMapping({ corners: [[0, 0], [1, 1], [2, 2], [0, 5]], mids: [[1, 0], [2, 1], [1, 3], [0, 2]] }), null);
  assert.strictEqual(RQ.estimateAspect([[0, 0], [1, 1], [2, 2], [0, 5]], 100, 100), null);
});

// ---------- mapping ----------
test('mapping object shape', () => {
  const c = [[10, 20], [900, 60], [950, 700], [40, 640]];
  const mids = edgeCentres(c).map(p => [p[0] + 3, p[1] - 2]);
  for (const mm of [null, undefined, mids]) {
    const m = RQ.makeMapping({ corners: c, mids: mm });
    assert.strictEqual(m.useMids, mm === mids);
    assert.ok(m.H instanceof Float64Array && m.H.length === 9 && m.H[8] === 1);
    assert.ok(m.D instanceof Float64Array && m.D.length === 8);
    if (!m.useMids) assert.ok(m.D.every(x => x === 0));
    const out = [0, 0];
    assert.strictEqual(m.map(0.5, 0.5, out), true);
    const f = new Float64Array(2);
    m.map(0.5, 0.5, f); nearPt(f, out, 0);
  }
  // D_j = mids[j] - base(mid uv)
  const m = RQ.makeMapping({ corners: c, mids }), b = RQ.baseMidpoints(c);
  for (let j = 0; j < 4; j++) nearPt([m.D[2 * j], m.D[2 * j + 1]], [mids[j][0] - b[j][0], mids[j][1] - b[j][1]], 1e-9, 'D');
  // partial mids: a null entry means no correction on that edge
  const mp = RQ.makeMapping({ corners: c, mids: [mids[0], null, null, null] });
  assert.ok(mp.useMids && mp.D[0] !== 0 && mp.D.slice(2).every(x => x === 0));
});

test('baseMidpoints are the projective middles, nearer to the distant corner', () => {
  const c = [[10, 20], [900, 60], [950, 700], [40, 640]];
  const H = RQ.solveHomography(c), b = RQ.baseMidpoints(c);
  for (let j = 0; j < 4; j++) nearPt(b[j], applyH(H, MID_UV[j][0], MID_UV[j][1]), 1e-9);
  // for a parallelogram they are the plain edge centres
  const p = [[0, 0], [100, 10], [120, 80], [20, 70]], pb = RQ.baseMidpoints(p), pc = edgeCentres(p);
  for (let j = 0; j < 4; j++) nearPt(pb[j], pc[j], 1e-9);
  // top edge far away (shorter): the side midpoints lie above the halfway points (stated in the Help)
  const far = [[300, 100], [700, 100], [1000, 700], [0, 700]], fb = RQ.baseMidpoints(far), fc = edgeCentres(far);
  assert.ok(fb[1][1] < fc[1][1] - 10 && fb[3][1] < fc[3][1] - 10);
});

test('untouched midpoints give exactly the 4-point perspective transform', () => {
  const r = rng(2), a = [0, 0], b = [0, 0];
  for (let k = 0; k < 20; k++) {
    const c = randomQuad(r, 250);
    const H = RQ.solveHomography(c);
    const per = RQ.makeMapping({ corners: c });
    const cur = RQ.makeMapping({ corners: c, mids: RQ.baseMidpoints(c) });
    for (let n = 0; n < 200; n++) {
      const u = -0.2 + 1.4 * r(), v = -0.2 + 1.4 * r();
      assert.ok(per.map(u, v, a)); assert.ok(cur.map(u, v, b));
      nearPt(a, applyH(H, u, v), 1e-8, '4 points vs H');
      nearPt(b, a, 1e-8, '8 points vs 4 points');
    }
  }
});

test('the mapping passes exactly through all 8 control points', () => {
  const r = rng(4), out = [0, 0];
  for (let k = 0; k < 30; k++) {
    const c = randomQuad(r, 250), mids = randomMids(r, c, 150);
    const m = RQ.makeMapping({ corners: c, mids });
    for (let i = 0; i < 4; i++) {
      assert.ok(m.map(CORNER_UV[i][0], CORNER_UV[i][1], out)); nearPt(out, c[i], 1e-9, 'corner');
      assert.ok(m.map(MID_UV[i][0], MID_UV[i][1], out)); nearPt(out, mids[i], 1e-9, 'mid');
    }
  }
});

test('finite and continuous outside [0,1]; correction is extended constantly', () => {
  const c = [[100, 80], [1100, 120], [1050, 820], [60, 760]];
  const mids = edgeCentres(c).map((p, j) => [p[0] + 15 * (j - 1.5), p[1] - 12 * (j - 1)]);
  const a = [0, 0], b = [0, 0], e = 1e-7;
  for (const [name, mm] of [['4 points', null], ['8 points', mids]]) {
    const m = RQ.makeMapping({ corners: c, mids: mm });
    for (const u of [-0.3, 0, 0.5, 1, 1.4]) for (const v of [-0.3, 0, 0.5, 1, 1.4]) {
      assert.ok(m.map(u, v, a), name + ' valid at ' + u + ',' + v);
      assert.ok(Number.isFinite(a[0]) && Number.isFinite(a[1]));
      for (const [du, dv] of [[e, 0], [-e, 0], [0, e], [0, -e], [e, e]]) {
        assert.ok(m.map(u + du, v + dv, b));
        assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3, name + ' continuity at ' + u + ',' + v);
      }
    }
  }
  // outside the rectangle the correction equals its value at the clamped (u,v)
  const per = RQ.makeMapping({ corners: c });
  const cur = RQ.makeMapping({ corners: c, mids });
  const p0 = [0, 0], p1 = [0, 0];
  per.map(0.3, 0, p0); cur.map(0.3, 0, p1);
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
  per.map(0.3, -0.25, p0); cur.map(0.3, -0.25, p1);
  nearPt([p1[0] - p0[0], p1[1] - p0[1]], [dx, dy], 1e-9, 'constant extension');
  per.map(1.3, -0.25, p0); cur.map(1.3, -0.25, p1);
  nearPt(p1, p0, 1e-12, 'no correction beyond a corner');
  // beyond the horizon -> invalid
  const strong = RQ.makeMapping({ corners: CORNER_UV.map(q => applyH([900, 60, 120, -40, 640, 80, -0.6, 0, 1], q[0], q[1])) });
  near(strong.H[6], -0.6, 1e-9);
  assert.strictEqual(strong.map(1.5, 0.5, a), true);
  assert.strictEqual(strong.map(1.7, 0.5, a), false);
});

test('sampleEdge follows the edge order and direction', () => {
  const c = [[100, 80], [1100, 120], [1050, 820], [60, 760]];
  const mids = RQ.baseMidpoints(c).map(p => [p[0] + 9, p[1] + 7]);
  for (const mm of [null, mids]) {
    const m = RQ.makeMapping({ corners: c, mids: mm });
    for (let e = 0; e < 4; e++) {
      const pl = RQ.sampleEdge(m, e, 16);
      assert.ok(pl instanceof Float64Array && pl.length === 34);
      nearPt([pl[0], pl[1]], c[e], 1e-9, 'start');
      nearPt([pl[32], pl[33]], c[(e + 1) & 3], 1e-9, 'end');
      if (m.useMids) nearPt([pl[16], pl[17]], mids[e], 1e-9, 'mid');
    }
  }
});

// ---------- aspect ----------
function projectRect(rw, rh, f, W, H, rx, ry, rz, t) {
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
  // R = Rz * Ry * Rx
  const R = [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx]];
  return [[-rw / 2, -rh / 2], [rw / 2, -rh / 2], [rw / 2, rh / 2], [-rw / 2, rh / 2]].map(p => {
    const X = R[0][0] * p[0] + R[0][1] * p[1] + t[0], Y = R[1][0] * p[0] + R[1][1] * p[1] + t[1], Z = R[2][0] * p[0] + R[2][1] * p[1] + t[2];
    assert.ok(Z > 0);
    return [f * X / Z + W / 2, f * Y / Z + H / 2];
  });
}

test('estimateAspect: synthetic pinhole camera, arbitrary rotation (within 1%)', () => {
  const W = 4000, H = 3000;
  let c = projectRect(210, 297, 3000, W, H, 0.4, -0.3, 0.2, [20, -10, 900]);
  near(RQ.estimateAspect(c, W, H), 210 / 297, 0.01 * 210 / 297);
  const r = rng(5);
  for (let k = 0; k < 200; k++) {
    const rw = 100 + 400 * r(), rh = 100 + 400 * r(), f = 1500 + 6000 * r();
    const sg = () => (r() < 0.5 ? -1 : 1) * (0.12 + 0.5 * r());
    c = projectRect(rw, rh, f, W, H, sg(), sg(), (r() - 0.5) * 2, [(r() - 0.5) * 100, (r() - 0.5) * 100, 900 + 600 * r()]);
    const est = RQ.estimateAspect(c, W, H);
    near(est, rw / rh, 0.01 * rw / rh, 'trial ' + k);
  }
});

test('estimateAspect: fronto-parallel and single-vanishing-point fallbacks', () => {
  near(RQ.estimateAspect([[300, 200], [1100, 200], [1100, 700], [300, 700]], 2000, 1500), 1.6, 1e-9, 'axis aligned');
  // in-plane rotation only: still fronto-parallel
  let c = projectRect(300, 200, 2500, 4000, 3000, 0, 0, 0.5, [50, 30, 1000]);
  near(RQ.estimateAspect(c, 4000, 3000), 1.5, 1e-6, 'rolled');
  // tilt about one axis only (trapezoid): f is not observable, the assumed default (0.8 * long side) is used
  c = projectRect(300, 200, 0.8 * 4000, 4000, 3000, 0.6, 0, 0, [0, 0, 1000]);
  near(RQ.estimateAspect(c, 4000, 3000), 1.5, 0.015, 'trapezoid, f = assumed');
  c = projectRect(300, 200, 0.8 * 4000, 4000, 3000, 0, -0.5, 0, [0, 0, 1000]);
  near(RQ.estimateAspect(c, 4000, 3000), 1.5, 0.015, 'trapezoid about y, f = assumed');
  // always a positive finite number for a valid quad
  const r = rng(6);
  for (let k = 0; k < 200; k++) {
    const e = RQ.estimateAspect(randomQuad(r, 300), 1400, 1000);
    assert.ok(Number.isFinite(e) && e > 0, 'finite positive');
  }
});

test('defaultAspect / defaultWidth', () => {
  near(RQ.defaultAspect([[0, 0], [400, 0], [400, 200], [0, 200]]), 2, 1e-12);
  // diagonals: (500-10, 320-20) and (480-30, 40-300)
  near(RQ.defaultAspect([[10, 20], [480, 40], [500, 320], [30, 300]]), (490 / 300 + 450 / 260) / 2, 1e-12);
  near(RQ.defaultAspect([[0, 0], [100, 50], [200, 0], [0, 100]]), 100 / 50, 1e-12, 'first diagonal flat');
  near(RQ.defaultAspect([[0, 0], [100, 50], [200, 100], [0, 50]]), 200 / 100, 1e-12, 'second diagonal flat');
  assert.strictEqual(RQ.defaultAspect([[0, 0], [100, 0], [200, 0], [50, 0]]), 1);
  assert.strictEqual(RQ.defaultWidth([[10, 20], [480, 40], [500.4, 320], [30, 300]]), 490);
  assert.strictEqual(RQ.defaultWidth([[0, 0], [300.6, 0], [200, 100], [0, 100]]), 301);
  assert.strictEqual(RQ.defaultWidth([[5, 0], [5.2, 0], [5.1, 9], [5, 9]]), 1);
});

test('quadInfo', () => {
  let q = RQ.quadInfo([[0, 0], [4, 0], [4, 3], [0, 3]]);
  assert.deepStrictEqual(q, { convex: true, clockwise: true, selfIntersecting: false, area: 12 });
  q = RQ.quadInfo([[0, 0], [0, 3], [4, 3], [4, 0]]);
  assert.deepStrictEqual(q, { convex: true, clockwise: false, selfIntersecting: false, area: 12 });
  q = RQ.quadInfo([[0, 0], [4, 0], [1, 1], [0, 4]]); // dart
  assert.ok(!q.convex && q.clockwise && !q.selfIntersecting); near(q.area, 4, 1e-12);
  q = RQ.quadInfo([[0, 0], [4, 0], [0, 3], [4, 3]]); // bow-tie
  assert.ok(!q.convex && q.selfIntersecting);
  q = RQ.quadInfo([[0, 0], [4, 3], [4, 0], [0, 3]]); // bow-tie, other pair of edges
  assert.ok(!q.convex && q.selfIntersecting);
});

test('rotatePoints', () => {
  const w = 640, h = 480, pts = [[0, 0], [640, 0], [100.5, 300.25], null, [640, 480]];
  const cw = RQ.rotatePoints(pts, w, h, 1);
  assert.deepStrictEqual(cw, [[480, 0], [480, 640], [179.75, 100.5], null, [0, 640]]);
  const ccw = RQ.rotatePoints(pts, w, h, -1);
  assert.deepStrictEqual(ccw, [[0, 640], [0, 0], [300.25, 539.5], null, [480, 0]]);
  assert.notStrictEqual(cw, pts);
  assert.deepStrictEqual(RQ.rotatePoints(cw, h, w, -1), pts, 'cw then ccw');
  assert.deepStrictEqual(RQ.rotatePoints(ccw, h, w, 1), pts, 'ccw then cw');
  let p = pts, pw = w, ph = h;
  for (let k = 0; k < 4; k++) { p = RQ.rotatePoints(p, pw, ph, 1); const t = pw; pw = ph; ph = t; }
  assert.deepStrictEqual(p, pts, '4 x cw');
});

// ---------- render ----------
test('render: identity mapping reproduces a random image exactly (bilinear, bicubic, 4 and 8 points)', () => {
  const r = rng(7), w = 37, h = 23, img = randomImage(r, w, h, false);
  for (const interp of ['bilinear', 'bicubic']) for (const mids of [null, RQ.baseMidpoints(fullRect(w, h))]) {
    const out = RQ.render({ src: img, corners: fullRect(w, h), mids,
      outW: w, outH: h, u0: 0, v0: 0, u1: 1, v1: 1, rowStart: 0, rowEnd: h, interp, ss: 1, bg: [1, 2, 3, 4] });
    assert.ok(out instanceof Uint8ClampedArray && out.length === w * h * 4);
    assert.strictEqual(maxDiff(out, img.data), 0, interp + (mids ? ' 8' : ' 4') + ' points');
  }
  // defaults: window 0..1, all rows, ss 1, bilinear
  const out = RQ.render({ src: img, corners: fullRect(w, h), outW: w, outH: h });
  assert.strictEqual(maxDiff(out, img.data), 0, 'defaults');
});

test('render: 2x downscale with ss=2 of a constant image stays constant', () => {
  const w = 40, h = 30, d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) { d[i] = 201; d[i + 1] = 77; d[i + 2] = 13; d[i + 3] = 190; }
  for (const interp of ['bilinear', 'bicubic']) for (const ss of [2, 3, 4]) {
    const out = RQ.render({ src: { data: d, width: w, height: h }, corners: fullRect(w, h),
      outW: w / 2, outH: h / 2, u0: 0, v0: 0, u1: 1, v1: 1, interp, ss, bg: [0, 0, 0, 0] });
    assert.strictEqual(out.length, (w / 2) * (h / 2) * 4);
    for (let i = 0; i < out.length; i += 4) {
      assert.ok(out[i] === 201 && out[i + 1] === 77 && out[i + 2] === 13 && out[i + 3] === 190, interp + ' ss' + ss + ' @' + i);
    }
  }
});

test('render: ss box average of a random image equals the block mean', () => {
  const r = rng(8), w = 16, h = 12, img = randomImage(r, w, h, true);
  const out = RQ.render({ src: img, corners: fullRect(w, h), outW: w / 2, outH: h / 2, interp: 'bilinear', ss: 2 });
  for (let j = 0; j < h / 2; j++) for (let i = 0; i < w / 2; i++) for (let ch = 0; ch < 3; ch++) {
    let s = 0;
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) s += img.data[((2 * j + b) * w + 2 * i + a) * 4 + ch];
    near(out[(j * (w / 2) + i) * 4 + ch], s / 4, 0.5 + 1e-9, 'block mean');
  }
});

test('render: out-of-image area and invalid mapping get bg; premultiplied averaging with transparent bg', () => {
  const w = 8, h = 8, d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) { d[i] = 200; d[i + 1] = 100; d[i + 2] = 50; d[i + 3] = 255; }
  const src = { data: d, width: w, height: h }, bg = [9, 8, 7, 6];
  // window -0.5..1.5: outer quarter-frame is outside the image
  let out = RQ.render({ src, corners: fullRect(w, h), outW: 16, outH: 16, u0: -0.5, v0: -0.5, u1: 1.5, v1: 1.5, interp: 'bicubic', ss: 1, bg });
  for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
    const inside = i >= 4 && i < 12 && j >= 4 && j < 12, o = (j * 16 + i) * 4;
    assert.deepStrictEqual(Array.from(out.subarray(o, o + 4)), inside ? [200, 100, 50, 255] : bg, 'pixel ' + i + ',' + j);
  }
  // degenerate corners -> everything bg
  out = RQ.render({ src, corners: [[0, 0], [1, 1], [2, 2], [3, 3]], outW: 5, outH: 3, bg });
  assert.strictEqual(out.length, 60);
  for (let o = 0; o < 60; o += 4) assert.deepStrictEqual(Array.from(out.subarray(o, o + 4)), bg);
  // beyond the horizon -> bg
  const cs = CORNER_UV.map(q => applyH([6, 0, 1, 0, 6, 1, -0.6, 0, 1], q[0], q[1]));
  out = RQ.render({ src, corners: cs, outW: 40, outH: 4, u0: 0, v0: 0, u1: 2, v1: 1, bg });
  assert.deepStrictEqual(Array.from(out.subarray(39 * 4, 40 * 4)), bg, 'horizon');
  // half-covered pixels: transparent bg must not darken the colour
  // (output pixel 0 covers source x in [-0.5, 0.5]: one sub-sample column outside, one inside)
  out = RQ.render({ src, corners: fullRect(w, h), outW: 9, outH: 8, u0: -0.0625, v0: 0, u1: 1.0625, v1: 1, interp: 'bilinear', ss: 2, bg: [0, 0, 0, 0] });
  for (let j = 0; j < 8; j++) {
    const o = j * 9 * 4;
    assert.deepStrictEqual(Array.from(out.subarray(o, o + 3)), [200, 100, 50], 'edge colour');
    assert.ok(out[o + 3] === 127 || out[o + 3] === 128, 'edge alpha ' + out[o + 3]);
    assert.deepStrictEqual(Array.from(out.subarray(o + 4, o + 8)), [200, 100, 50, 255], 'interior');
  }
  // fully transparent result keeps alpha 0
  out = RQ.render({ src, corners: fullRect(w, h), outW: 4, outH: 4, u0: 2, v0: 2, u1: 3, v1: 3, ss: 2, bg: [255, 255, 255, 0] });
  for (let o = 0; o < out.length; o += 4) assert.deepStrictEqual(Array.from(out.subarray(o, o + 4)), [255, 255, 255, 0]);
});

test('render: rowStart/rowEnd strips concatenate to the full render', () => {
  const r = rng(9), w = 64, h = 48, img = randomImage(r, w, h, true);
  const c = [[5, 4], [60, 8], [57, 44], [3, 40]], curved = randomMids(r, c, 4);
  for (const [mids, interp, ss] of [[null, 'bicubic', 1], [curved, 'bilinear', 2], [curved, 'bicubic', 3]]) {
    const job = { src: img, corners: c, mids, outW: 50, outH: 41, u0: -0.05, v0: -0.05, u1: 1.05, v1: 1.05, interp, ss, bg: [10, 20, 30, 255] };
    const full = RQ.render(Object.assign({}, job, { rowStart: 0, rowEnd: 41 }));
    assert.strictEqual(full.length, 50 * 41 * 4);
    const cat = new Uint8ClampedArray(full.length);
    let o = 0;
    for (const [a, b] of [[0, 7], [7, 8], [8, 30], [30, 41]]) {
      const s = RQ.render(Object.assign({}, job, { rowStart: a, rowEnd: b }));
      assert.strictEqual(s.length, (b - a) * 50 * 4);
      cat.set(s, o); o += s.length;
    }
    assert.strictEqual(maxDiff(cat, full), 0, interp + ' ss=' + ss);
    assert.strictEqual(RQ.render(Object.assign({}, job, { rowStart: 5, rowEnd: 5 })).length, 0);
  }
});

test('render agrees with mapping.map (ramp image, 4 and 8 points, margin window, srcScale, ss)', () => {
  // Reduced copy (scale 0.5) of a virtual 240 x 180 image; channels are linear ramps so that
  // bilinear and Catmull-Rom sampling are exact away from the image border.
  const w = 120, h = 90, sc = 0.5, d = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const o = (j * w + i) * 4;
    d[o] = 2 * i; d[o + 1] = 2 * j + 20; d[o + 2] = i + j; d[o + 3] = 255;
  }
  const src = { data: d, width: w, height: h };
  const c = [[30, 24], [214, 36], [204, 160], [22, 150]];
  const curved = edgeCentres(c).map((p, j) => [p[0] + 4 * (j - 1.5), p[1] + 3 * (1 - j)]);
  const bg = [0, 0, 0, 255], p = [0, 0];
  let checked = 0;
  for (const mids of [null, curved]) for (const interp of ['bilinear', 'bicubic']) for (const ss of [1, 2]) {
    const m = RQ.makeMapping({ corners: c, mids });
    const outW = 45, outH = 31, u0 = -0.05, v0 = -0.08, u1 = 1.05, v1 = 1.08;
    const out = RQ.render({ src, corners: c, mids, outW, outH, u0, v0, u1, v1, interp, ss, bg, srcScaleX: sc, srcScaleY: sc });
    for (let j = 0; j < outH; j++) for (let i = 0; i < outW; i++) {
      let R = 0, G = 0, B = 0, interior = true;
      for (let sj = 0; sj < ss; sj++) for (let si = 0; si < ss; si++) {
        const u = u0 + (i + (si + 0.5) / ss) / outW * (u1 - u0), v = v0 + (j + (sj + 0.5) / ss) / outH * (v1 - v0);
        assert.ok(m.map(u, v, p));
        const x = p[0] * sc, y = p[1] * sc;
        if (!(x > 2 && x < w - 2 && y > 2 && y < h - 2)) interior = false;
        R += 2 * (x - 0.5); G += 2 * (y - 0.5) + 20; B += x + y - 1;
      }
      if (!interior) continue;
      const n = ss * ss, o = (j * outW + i) * 4;
      near(out[o], R / n, 0.51, interp + ' R'); near(out[o + 1], G / n, 0.51, 'G'); near(out[o + 2], B / n, 0.51, 'B');
      assert.strictEqual(out[o + 3], 255);
      checked++;
    }
  }
  assert.ok(checked > 10000, 'enough pixels checked: ' + checked);
});

test('fitMargins: full margin when there is room, stops at the photo edge, never leaves the photo', () => {
  const sq = RQ.makeMapping({ corners: [[400, 300], [600, 300], [600, 400], [400, 400]] });
  const a = RQ.fitMargins(sq, 1000, 700, 0.25);
  for (const k of ['top', 'right', 'bottom', 'left']) near(a[k], 0.25, 1e-12, k);
  assert.deepStrictEqual(RQ.fitMargins(sq, 1000, 700, 0), { top: 0, right: 0, bottom: 0, left: 0 });
  assert.deepStrictEqual(RQ.fitMargins(null, 1000, 700, 0.5), { top: 0, right: 0, bottom: 0, left: 0 });
  // 20 px room on the left (10% of 200), 10 px on top (10% of 100), plenty elsewhere
  const b = RQ.fitMargins(RQ.makeMapping({ corners: [[20, 10], [220, 10], [220, 110], [20, 110]] }), 1000, 700, 0.5);
  near(b.left, 0.1, 1e-3); near(b.top, 0.1, 1e-3); near(b.right, 0.5, 1e-12); near(b.bottom, 0.5, 1e-12);
  // random quads, 4 and 8 points: the whole window stays inside the photo
  const r = rng(77), p = [0, 0];
  for (let n = 0; n < 60; n++) {
    const c = randomQuad(r, 160);
    const curved = RQ.baseMidpoints(c).map((q) => [q[0] + (r() - 0.5) * 20, q[1] + (r() - 0.5) * 20]);
    for (const mids of [null, curved]) {
      const m = RQ.makeMapping({ corners: c, mids }), g = RQ.fitMargins(m, 1400, 1000, 3);
      for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) {
        const u = -g.left + i / 40 * (1 + g.left + g.right), v = -g.top + j / 40 * (1 + g.top + g.bottom);
        assert.ok(m.map(u, v, p), 'valid');
        assert.ok(p[0] > -1.5 && p[1] > -1.5 && p[0] < 1401.5 && p[1] < 1001.5, String(p));
      }
    }
  }
});

test("render: edge 'clamp' repeats the border pixel instead of bg", () => {
  const d = new Uint8ClampedArray(4 * 4 * 4).fill(200);
  const job = { src: { data: d, width: 4, height: 4 }, corners: [[0, 0], [4, 0], [4, 4], [0, 4]], outW: 8, outH: 8, u0: -0.5, v0: -0.5, u1: 1.5, v1: 1.5, bg: [0, 0, 0, 0] };
  for (const interp of ['bilinear', 'bicubic']) {
    assert.ok(RQ.render(Object.assign({ edge: 'clamp', interp }, job)).every((x) => x === 200), interp);
    assert.strictEqual(RQ.render(Object.assign({ interp }, job))[3], 0);
  }
});

// ---------- timing ----------
{
  const r = rng(10), w = 2000, h = 1500, img = randomImage(r, w, h, true);
  const c = [[120, 90], [1880, 160], [1930, 1400], [60, 1340]];
  const mids = RQ.baseMidpoints(c).map(p => [p[0] + 6, p[1] - 5]);
  const time = (label, job) => {
    const t0 = performance.now();
    const out = RQ.render(Object.assign({ src: img, corners: c, outW: w, outH: h, u0: 0, v0: 0, u1: 1, v1: 1, bg: [0, 0, 0, 255] }, job));
    const ms = performance.now() - t0;
    console.log('TIME  ' + label + ': ' + ms.toFixed(0) + ' ms (' + (out.length / 4 / 1e6 / (ms / 1000)).toFixed(1) + ' MP/s)');
  };
  RQ.render({ src: img, corners: c, outW: 400, outH: 300, interp: 'bicubic', ss: 1 }); // warm-up
  time('2000x1500 bicubic  4 points ss=1', { interp: 'bicubic', ss: 1 });
  time('2000x1500 bicubic  8 points ss=1', { mids, interp: 'bicubic', ss: 1 });
  time('2000x1500 bilinear 4 points ss=1', { interp: 'bilinear', ss: 1 });
  time('2000x1500 bicubic  8 points ss=2', { mids, interp: 'bicubic', ss: 2 });
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) process.exit(1);
