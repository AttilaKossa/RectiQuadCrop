/* RectiQuadCrop - pure maths core (no DOM, no dependencies).
 * Classic script: runs unchanged in a page, a Web Worker and Node. Sets globalThis.RQCore.
 *
 * Conventions
 *   source image : continuous pixels, x right, y down; pixel (i,j) covers [i,i+1)x[j,j+1)
 *   target rect  : (u,v) in [0,1]^2, u right, v down
 *   corners      : [TL, TR, BR, BL]              at uv (0,0) (1,0) (1,1) (0,1)
 *   mids / edges : [top, right, bottom, left]    at uv (.5,0) (1,.5) (.5,1) (0,.5)
 *
 * Mapping (target uv -> source xy)
 *   p(u,v) = base(u,v) + sum_j Nmid_j(xi_c, eta_c) * D_j,   D_j = mids[j] - base(mid uv of edge j)
 *   base = homography through the corners; Nmid_j = quadratic edge function, 1 at midpoint j and 0 at
 *   the other seven points; xi = 2u-1, eta = 2v-1, both clamped to [-1,1] for the correction term.
 *   Without mids the mapping is the pure 4-point perspective transform.
 */
(function () {
  'use strict';

  const VERSION = '1.0.0';
  const W_EPS = 1e-9;     // homography: w <= W_EPS means "beyond the horizon"
  const REL_EPS = 1e-10;  // relative collinearity tolerance (cross product / bbox diagonal^2)

  // Number of collinear corner triples (0..4). Returns 4 for malformed or non-finite input.
  function collinearTriples(c) {
    if (!c || c.length !== 4) return 4;
    let xa = Infinity, xb = -Infinity, ya = Infinity, yb = -Infinity;
    for (let i = 0; i < 4; i++) {
      const p = c[i];
      if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return 4;
      if (p[0] < xa) xa = p[0];
      if (p[0] > xb) xb = p[0];
      if (p[1] < ya) ya = p[1];
      if (p[1] > yb) yb = p[1];
    }
    const tol = REL_EPS * ((xb - xa) * (xb - xa) + (yb - ya) * (yb - ya));
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const a = c[i], b = c[(i + 1) & 3], d = c[(i + 2) & 3];
      const cr = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
      if (!(Math.abs(cr) > tol)) n++;
    }
    return n;
  }

  // Unit square -> quad homography (Heckbert's closed form). Row-major, H[8] = 1.
  function solveHomography(corners) {
    if (collinearTriples(corners) > 0) return null;
    const x0 = corners[0][0], y0 = corners[0][1], x1 = corners[1][0], y1 = corners[1][1];
    const x2 = corners[2][0], y2 = corners[2][1], x3 = corners[3][0], y3 = corners[3][1];
    const dx1 = x1 - x2, dy1 = y1 - y2, dx2 = x3 - x2, dy2 = y3 - y2;
    const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
    const den = dx1 * dy2 - dx2 * dy1;
    const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
    const H = new Float64Array(9);
    H[0] = x1 - x0 + g * x1; H[1] = x3 - x0 + h * x3; H[2] = x0;
    H[3] = y1 - y0 + g * y1; H[4] = y3 - y0 + h * y3; H[5] = y0;
    H[6] = g; H[7] = h; H[8] = 1;
    for (let i = 0; i < 8; i++) if (!Number.isFinite(H[i])) return null;
    return H;
  }

  const MID_UV = [0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5];

  // Edge midpoints of the base map: projective ('h') or Euclidean ('b').
  function baseMidpoints(corners) {
    const H = solveHomography(corners);
    if (!H) return null;
    const r = [];
    for (let j = 0; j < 4; j++) {
      const u = MID_UV[2 * j], v = MID_UV[2 * j + 1];
      const w = H[6] * u + H[7] * v + H[8];
      if (!(w > W_EPS)) return null;
      r.push([(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w]);
    }
    return r;
  }

  // Evaluate the mapping. The same formula is inlined in render() and mirrored by the UI shader.
  function mapPoint(m, u, v, out) {
    const H = m.H;
    const w = H[6] * u + H[7] * v + H[8];
    if (!(w > W_EPS)) { out[0] = NaN; out[1] = NaN; return false; }
    let x = (H[0] * u + H[1] * v + H[2]) / w;
    let y = (H[3] * u + H[4] * v + H[5]) / w;
    if (m.useMids) {
      const D = m.D;
      let xi = 2 * u - 1, et = 2 * v - 1;
      xi = xi < -1 ? -1 : xi > 1 ? 1 : xi;
      et = et < -1 ? -1 : et > 1 ? 1 : et;
      const qx = 0.5 * (1 - xi * xi), qy = 0.5 * (1 - et * et);
      const nt = qx * (1 - et), nr = qy * (1 + xi), nb = qx * (1 + et), nl = qy * (1 - xi);
      x += nt * D[0] + nr * D[2] + nb * D[4] + nl * D[6];
      y += nt * D[1] + nr * D[3] + nb * D[5] + nl * D[7];
    }
    out[0] = x; out[1] = y;
    return x === x && y === y;
  }

  // Build a mapping object, or null when the corners are degenerate.
  // Individual entries of mids may be null: that edge then gets no correction.
  function makeMapping(opts) {
    if (!opts) return null;
    const mids = opts.mids, H = solveHomography(opts.corners);
    if (!H) return null;
    const D = new Float64Array(8);
    const m = { useMids: false, H: H, D: D, map: null };
    m.map = function (u, v, out) { return mapPoint(m, u, v, out); };
    if (mids) {
      const t = [0, 0];
      for (let j = 0; j < 4; j++) {
        const q = mids[j];
        if (!q || !Number.isFinite(q[0]) || !Number.isFinite(q[1])) continue;
        if (!mapPoint(m, MID_UV[2 * j], MID_UV[2 * j + 1], t)) continue; // useMids is still false: pure base
        D[2 * j] = q[0] - t[0];
        D[2 * j + 1] = q[1] - t[1];
        m.useMids = true;
      }
    }
    return m;
  }

  // Polyline (n segments) along one edge of the rectangle, in edge direction. Invalid points are NaN.
  function sampleEdge(mapping, edgeIndex, n) {
    n = Math.max(1, n | 0);
    const r = new Float64Array(2 * (n + 1)), t = [0, 0];
    for (let k = 0; k <= n; k++) {
      const s = k / n;
      let u, v;
      if (edgeIndex === 0) { u = s; v = 0; }
      else if (edgeIndex === 1) { u = 1; v = s; }
      else if (edgeIndex === 2) { u = 1 - s; v = 1; }
      else { u = 0; v = 1 - s; }
      mapping.map(u, v, t);
      r[2 * k] = t[0]; r[2 * k + 1] = t[1];
    }
    return r;
  }

  // Mean of the width/height ratios of the two diagonals.
  function defaultAspect(c) {
    const h1 = Math.abs(c[2][1] - c[0][1]), h2 = Math.abs(c[1][1] - c[3][1]);
    const ok1 = h1 >= 1e-9, ok2 = h2 >= 1e-9;
    const r1 = ok1 ? Math.abs(c[2][0] - c[0][0]) / h1 : 0;
    const r2 = ok2 ? Math.abs(c[1][0] - c[3][0]) / h2 : 0;
    if (ok1 && ok2) return (r1 + r2) / 2;
    return ok1 ? r1 : ok2 ? r2 : 1;
  }

  function defaultWidth(c) {
    const w = Math.round(Math.max(Math.abs(c[2][0] - c[0][0]), Math.abs(c[1][0] - c[3][0])));
    return w >= 1 ? w : 1;
  }

  // Assumed focal length (in units of the longer image side) when it cannot be recovered
  // from the quad: ~28 mm equivalent, typical of a phone main camera.
  const F_DEFAULT = 0.8;

  // True width/height of the physical rectangle (Zhang & He, "Whiteboard scanning and image
  // enhancement"), square pixels, principal point at the image centre.
  function estimateAspect(corners, imgW, imgH) {
    if (collinearTriples(corners) > 0) return null;
    const cx = imgW / 2, cy = imgH / 2, L = Math.max(imgW, imgH);
    // Paper numbering: m1 = TL, m2 = TR, m3 = BL, m4 = BR (relative to the principal point).
    const x1 = corners[0][0] - cx, y1 = corners[0][1] - cy, x2 = corners[1][0] - cx, y2 = corners[1][1] - cy;
    const x3 = corners[3][0] - cx, y3 = corners[3][1] - cy, x4 = corners[2][0] - cx, y4 = corners[2][1] - cy;
    const ax = y1 - y4, ay = x4 - x1, az = x1 * y4 - y1 * x4;   // m1 x m4
    const k2 = (ax * x3 + ay * y3 + az) / ((y2 - y4) * x3 + (x4 - x2) * y3 + (x2 * y4 - y2 * x4));
    const k3 = (ax * x2 + ay * y2 + az) / ((y3 - y4) * x2 + (x4 - x3) * y2 + (x3 * y4 - y3 * x4));
    const n21 = k2 * x2 - x1, n22 = k2 * y2 - y1, n23 = k2 - 1;
    const n31 = k3 * x3 - x1, n32 = k3 * y3 - y1, n33 = k3 - 1;
    // f^2 from the orthogonality of the two edge directions; needs both vanishing points finite.
    let f2 = NaN;
    if (Math.abs(n23) > 1e-7 && Math.abs(n33) > 1e-7) f2 = -(n21 * n31 + n22 * n32) / (n23 * n33);
    // Unusable or implausible focal length (one or both edge pairs parallel in the image, noisy
    // clicks, cropped photo): assume a typical one. If both pairs are parallel the f terms vanish
    // and this is exactly the paper's fallback.
    if (!(f2 > 0.04 * L * L && f2 < 400 * L * L)) f2 = F_DEFAULT * F_DEFAULT * L * L;
    let r = Math.sqrt((n21 * n21 + n22 * n22 + n23 * n23 * f2) / (n31 * n31 + n32 * n32 + n33 * n33 * f2));
    if (!(r > 0 && Number.isFinite(r))) {
      // Last resort: ratio of the mean opposite side lengths.
      const d = function (a, b) { return Math.hypot(corners[a][0] - corners[b][0], corners[a][1] - corners[b][1]); };
      r = (d(0, 1) + d(3, 2)) / (d(0, 3) + d(1, 2));
    }
    return r > 0 && Number.isFinite(r) ? r : null;
  }

  function cross3(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }

  function segmentsCross(a, b, c, d) {
    const d1 = cross3(a, b, c), d2 = cross3(a, b, d), d3 = cross3(c, d, a), d4 = cross3(c, d, b);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  }

  // area is the absolute shoelace area (net area for a self-intersecting quad).
  function quadInfo(c) {
    let s = 0, pos = 0, neg = 0;
    for (let i = 0; i < 4; i++) {
      const a = c[i], b = c[(i + 1) & 3];
      s += a[0] * b[1] - b[0] * a[1];
      const cr = cross3(a, b, c[(i + 2) & 3]);
      if (cr > 0) pos++; else if (cr < 0) neg++;
    }
    return {
      convex: pos === 4 || neg === 4,
      clockwise: s > 0,
      selfIntersecting: segmentsCross(c[0], c[1], c[2], c[3]) || segmentsCross(c[1], c[2], c[3], c[0]),
      area: Math.abs(s) / 2
    };
  }

  // Coordinates of points after the w x h image is rotated by 90 degrees (dir 1 = cw, -1 = ccw).
  function rotatePoints(points, w, h, dir) {
    return points.map(function (p) {
      if (!p) return null;
      return dir === 1 ? [h - p[1], p[0]] : [p[1], w - p[0]];
    });
  }

  // Largest margins (fractions of the rectangle size, each at most m) that stay inside the srcW x srcH photo.
  // The four sides grow together in small steps; a side stops where its outer line would leave the photo.
  function fitMargins(mapping, srcW, srcH, m) {
    const g = [0, 0, 0, 0];                      // top, right, bottom, left
    if (!mapping || !(m > 0)) return { top: 0, right: 0, bottom: 0, left: 0 };
    const STEPS = 60, N = 32, EPS = 0.01, out = [0, 0];
    const fits = function (side, val) {
      const keep = g[side];
      g[side] = val;
      const u0 = -g[3], u1 = 1 + g[1], v0 = -g[0], v1 = 1 + g[2];
      let ok = true;
      for (let k = 0; k <= N && ok; k++) {
        const t = k / N;
        const u = side === 1 ? u1 : side === 3 ? u0 : u0 + t * (u1 - u0);
        const v = side === 0 ? v0 : side === 2 ? v1 : v0 + t * (v1 - v0);
        ok = mapping.map(u, v, out) && out[0] >= -EPS && out[1] >= -EPS && out[0] <= srcW + EPS && out[1] <= srcH + EPS;
      }
      g[side] = keep;
      return ok;
    };
    const active = [true, true, true, true];
    for (let i = 1; i <= STEPS; i++) {
      const next = m * i / STEPS;
      for (let side = 0; side < 4; side++) {
        if (!active[side]) continue;
        if (fits(side, next)) { g[side] = next; continue; }
        let lo = g[side], hi = next;
        for (let b = 0; b < 12; b++) { const mid = (lo + hi) / 2; if (fits(side, mid)) lo = mid; else hi = mid; }
        g[side] = lo;
        active[side] = false;
      }
    }
    return { top: g[0], right: g[1], bottom: g[2], left: g[3] };
  }

  // Warp the source into rows rowStart..rowEnd-1 of the outW x outH output (straight-alpha RGBA).
  function render(job) {
    const src = job.src, sd = src.data, sw = src.width | 0, sh = src.height | 0;
    const outW = job.outW | 0, outH = job.outH | 0;
    const rowStart = job.rowStart == null ? 0 : job.rowStart | 0;
    const rowEnd = job.rowEnd == null ? outH : job.rowEnd | 0;
    const out = new Uint8ClampedArray(Math.max(0, rowEnd - rowStart) * outW * 4);
    const bg = job.bg || [0, 0, 0, 0];
    const bgR = +bg[0], bgG = +bg[1], bgB = +bg[2], bgA = +bg[3];
    const m = makeMapping(job);
    if (!m || sw < 1 || sh < 1) {
      for (let o = 0; o < out.length; o += 4) { out[o] = bgR; out[o + 1] = bgG; out[o + 2] = bgB; out[o + 3] = bgA; }
      return out;
    }
    const u0 = job.u0 == null ? 0 : +job.u0, v0 = job.v0 == null ? 0 : +job.v0;
    const du = ((job.u1 == null ? 1 : +job.u1) - u0) / outW, dv = ((job.v1 == null ? 1 : +job.v1) - v0) / outH;
    const scx = job.srcScaleX == null ? 1 : +job.srcScaleX, scy = job.srcScaleY == null ? 1 : +job.srcScaleY;
    const cubic = job.interp === 'bicubic';
    const clampEdge = job.edge === 'clamp';      // points outside the photo take its border pixel instead of bg
    let ss = job.ss | 0;
    ss = ss < 1 ? 1 : ss > 4 ? 4 : ss;
    const single = ss === 1, invN = 1 / (ss * ss);
    const offs = new Float64Array(ss);
    for (let k = 0; k < ss; k++) offs[k] = (k + 0.5) / ss;

    // Mapping coefficients as locals (formula identical to mapPoint).
    const useMids = m.useMids, H = m.H, D = m.D;
    const h0 = H[0], h1 = H[1], h2 = H[2], h3 = H[3], h4 = H[4], h5 = H[5], h6 = H[6], h7 = H[7], h8 = H[8];
    const d0 = D[0], d1 = D[1], d2 = D[2], d3 = D[3], d4 = D[4], d5 = D[5], d6 = D[6], d7 = D[7];

    const xmax = sw - 1, ymax = sh - 1, stride = sw * 4;
    const yo = new Int32Array(4), wy = new Float64Array(4);
    let o = 0;
    for (let j = rowStart; j < rowEnd; j++) {
      for (let i = 0; i < outW; i++, o += 4) {
        let aR = 0, aG = 0, aB = 0, aA = 0;
        for (let sj = 0; sj < ss; sj++) {
          const v = v0 + (j + offs[sj]) * dv;
          for (let si = 0; si < ss; si++) {
            const u = u0 + (i + offs[si]) * du;
            let x = 0, y = 0, ok = true;
            const w = h6 * u + h7 * v + h8;
            if (w > W_EPS) {
              x = (h0 * u + h1 * v + h2) / w;
              y = (h3 * u + h4 * v + h5) / w;
            } else ok = false;
            if (useMids) {
              let xi = 2 * u - 1, et = 2 * v - 1;
              xi = xi < -1 ? -1 : xi > 1 ? 1 : xi;
              et = et < -1 ? -1 : et > 1 ? 1 : et;
              const qx = 0.5 * (1 - xi * xi), qy = 0.5 * (1 - et * et);
              const nt = qx * (1 - et), nr = qy * (1 + xi), nb = qx * (1 + et), nl = qy * (1 - xi);
              x += nt * d0 + nr * d2 + nb * d4 + nl * d6;
              y += nt * d1 + nr * d3 + nb * d5 + nl * d7;
            }
            x *= scx; y *= scy;
            if (clampEdge && ok) { x = x < 0 ? 0 : x > sw ? sw : x; y = y < 0 ? 0 : y > sh ? sh : y; }
            let r, g, b, a;
            if (!(ok && x >= 0 && x <= sw && y >= 0 && y <= sh)) {
              r = bgR; g = bgG; b = bgB; a = bgA;
            } else if (cubic) {
              const fx = x - 0.5, fy = y - 0.5;
              const ix = Math.floor(fx), iy = Math.floor(fy);
              const tx = fx - ix, ty = fy - iy;
              // Catmull-Rom weights
              const wx0 = ((2 - tx) * tx - 1) * tx * 0.5, wx1 = ((3 * tx - 5) * tx * tx + 2) * 0.5;
              const wx2 = ((4 - 3 * tx) * tx + 1) * tx * 0.5, wx3 = (tx - 1) * tx * tx * 0.5;
              wy[0] = ((2 - ty) * ty - 1) * ty * 0.5; wy[1] = ((3 * ty - 5) * ty * ty + 2) * 0.5;
              wy[2] = ((4 - 3 * ty) * ty + 1) * ty * 0.5; wy[3] = (ty - 1) * ty * ty * 0.5;
              // Edge-clamped tap offsets (ix is in -1..sw-1, iy in -1..sh-1)
              const xa = (ix < 1 ? 0 : ix - 1) << 2, xb = (ix < 0 ? 0 : ix) << 2;
              const xc = (ix + 1 > xmax ? xmax : ix + 1) << 2, xd = (ix + 2 > xmax ? xmax : ix + 2) << 2;
              yo[0] = (iy < 1 ? 0 : iy - 1) * stride; yo[1] = (iy < 0 ? 0 : iy) * stride;
              yo[2] = (iy + 1 > ymax ? ymax : iy + 1) * stride; yo[3] = (iy + 2 > ymax ? ymax : iy + 2) * stride;
              r = 0; g = 0; b = 0; a = 0;
              for (let k = 0; k < 4; k++) {
                const ro = yo[k], wk = wy[k];
                const p0 = ro + xa, p1 = ro + xb, p2 = ro + xc, p3 = ro + xd;
                r += wk * (wx0 * sd[p0] + wx1 * sd[p1] + wx2 * sd[p2] + wx3 * sd[p3]);
                g += wk * (wx0 * sd[p0 + 1] + wx1 * sd[p1 + 1] + wx2 * sd[p2 + 1] + wx3 * sd[p3 + 1]);
                b += wk * (wx0 * sd[p0 + 2] + wx1 * sd[p1 + 2] + wx2 * sd[p2 + 2] + wx3 * sd[p3 + 2]);
                a += wk * (wx0 * sd[p0 + 3] + wx1 * sd[p1 + 3] + wx2 * sd[p2 + 3] + wx3 * sd[p3 + 3]);
              }
              r = r < 0 ? 0 : r > 255 ? 255 : r;
              g = g < 0 ? 0 : g > 255 ? 255 : g;
              b = b < 0 ? 0 : b > 255 ? 255 : b;
              a = a < 0 ? 0 : a > 255 ? 255 : a;
            } else {
              const fx = x - 0.5, fy = y - 0.5;
              const ix = Math.floor(fx), iy = Math.floor(fy);
              const tx = fx - ix, ty = fy - iy;
              const xa = (ix < 0 ? 0 : ix) << 2, xb = (ix + 1 > xmax ? xmax : ix + 1) << 2;
              const ra = (iy < 0 ? 0 : iy) * stride, rb = (iy + 1 > ymax ? ymax : iy + 1) * stride;
              const p00 = ra + xa, p10 = ra + xb, p01 = rb + xa, p11 = rb + xb;
              let t = sd[p00], q = sd[p01];
              t += (sd[p10] - t) * tx; q += (sd[p11] - q) * tx; r = t + (q - t) * ty;
              t = sd[p00 + 1]; q = sd[p01 + 1];
              t += (sd[p10 + 1] - t) * tx; q += (sd[p11 + 1] - q) * tx; g = t + (q - t) * ty;
              t = sd[p00 + 2]; q = sd[p01 + 2];
              t += (sd[p10 + 2] - t) * tx; q += (sd[p11 + 2] - q) * tx; b = t + (q - t) * ty;
              t = sd[p00 + 3]; q = sd[p01 + 3];
              t += (sd[p10 + 3] - t) * tx; q += (sd[p11 + 3] - q) * tx; a = t + (q - t) * ty;
            }
            if (single) {
              out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
            } else {
              aR += r * a; aG += g * a; aB += b * a; aA += a;   // premultiplied box average
            }
          }
        }
        if (!single) {
          if (aA > 0) {
            out[o] = aR / aA; out[o + 1] = aG / aA; out[o + 2] = aB / aA; out[o + 3] = aA * invN;
          } else {
            out[o] = bgR; out[o + 1] = bgG; out[o + 2] = bgB; out[o + 3] = 0;
          }
        }
      }
    }
    return out;
  }

  globalThis.RQCore = {
    VERSION: VERSION,
    solveHomography: solveHomography,
    baseMidpoints: baseMidpoints,
    makeMapping: makeMapping,
    sampleEdge: sampleEdge,
    defaultAspect: defaultAspect,
    defaultWidth: defaultWidth,
    estimateAspect: estimateAspect,
    quadInfo: quadInfo,
    rotatePoints: rotatePoints,
    fitMargins: fitMargins,
    render: render
  };
})();
