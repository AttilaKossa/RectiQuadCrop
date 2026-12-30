// ---------------------------------------------------------------------------
// Live preview: WebGL2 (per-pixel warp in a fragment shader) with a CPU fallback
// ---------------------------------------------------------------------------
const PV = {
  el: null, glCanvas: null, cpuCanvas: null,
  gl: null, prog: null, tex: null, u: {}, texVersion: -1, useGL: false, lost: false,
  cpu: { img: null, key: '', srcKey: -1, small: null, timer: 0 },
};

const VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// The mapping below must stay identical to RQCore.makeMapping().map
const FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uCanvas;   // device px
uniform vec3 uView;     // scale, tx, ty (device px)
uniform vec2 uRect;     // rectangle size in output px
uniform vec4 uExt;      // shown window: u0, v0, u1, v1
uniform vec2 uSrc;      // source size (point coordinate units)
uniform mat3 uH;
uniform vec2 uD[4];
uniform vec3 uBg;
out vec4 o;

bool mapUV(vec2 uv, out vec2 p) {
  vec3 q = uH * vec3(uv, 1.0);
  bool ok = q.z > 1e-9;
  p = q.xy / (ok ? q.z : 1.0);
  vec2 t = clamp(uv * 2.0 - 1.0, -1.0, 1.0);
  float ax = 1.0 - t.x * t.x, ay = 1.0 - t.y * t.y;
  p += 0.5 * ax * (1.0 - t.y) * uD[0] + 0.5 * (1.0 + t.x) * ay * uD[1]
     + 0.5 * ax * (1.0 + t.y) * uD[2] + 0.5 * (1.0 - t.x) * ay * uD[3];
  return ok;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uCanvas.y - gl_FragCoord.y);
  vec2 uv = (px - uView.yz) / uView.x / uRect;
  vec2 p;
  bool ok = mapUV(uv, p);
  vec2 tc = p / uSrc;
  vec4 c = texture(uTex, clamp(tc, 0.0, 1.0));
  vec3 col = ok ? mix(vec3(1.0), c.rgb, c.a) : vec3(1.0);
  if (uv.x < uExt.x || uv.y < uExt.y || uv.x > uExt.z || uv.y > uExt.w) col = uBg;
  o = vec4(col, 1.0);
}`;

function initGL() {
  const canvas = PV.glCanvas;
  if (/[?&]nogl\b/.test(location.search)) return false;
  let gl = null;
  try { gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: false }); } catch (e) { gl = null; }
  if (!gl) return false;
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader compile failed');
    return sh;
  };
  try {
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link failed');
    PV.prog = prog;
    for (const n of ['uTex', 'uCanvas', 'uView', 'uRect', 'uExt', 'uSrc', 'uH', 'uD', 'uBg']) PV.u[n] = gl.getUniformLocation(prog, n);
    PV.vao = gl.createVertexArray();
  } catch (e) {
    console.warn('RectiQuadCrop: WebGL preview unavailable –', e.message);
    return false;
  }
  PV.gl = gl; PV.tex = null; PV.texVersion = -1;
  return true;
}

function uploadTexture() {
  const gl = PV.gl;
  const maxSide = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096, 8192);
  let src = S.src;
  const big = Math.max(S.srcW, S.srcH);
  if (big > maxSide) {
    const k = maxSide / big;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(S.srcW * k)); c.height = Math.max(1, Math.round(S.srcH * k));
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(S.src, 0, 0, c.width, c.height);
    src = c;
  }
  if (PV.tex) gl.deleteTexture(PV.tex);
  PV.tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, PV.tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const ext = gl.getExtension('EXT_texture_filter_anisotropic');
  if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1));
  PV.texVersion = S.srcVersion;
}

function viewerBgRGB() {
  const m = /#([0-9a-f]{6})/i.exec(getComputedStyle(document.documentElement).getPropertyValue('--viewer'));
  const v = m ? parseInt(m[1], 16) : 0x0c0d10;
  return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255];
}

function drawOutGL(geo) {
  const gl = PV.gl, u = PV.u, m = S.mapping;
  const dpr = sizeCanvas(PV.glCanvas, outView);
  if (PV.texVersion !== S.srcVersion) uploadTexture();
  gl.viewport(0, 0, PV.glCanvas.width, PV.glCanvas.height);
  gl.useProgram(PV.prog);
  gl.bindVertexArray(PV.vao);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, PV.tex);
  gl.uniform1i(u.uTex, 0);
  gl.uniform2f(u.uCanvas, PV.glCanvas.width, PV.glCanvas.height);
  gl.uniform3f(u.uView, outView.scale * dpr, outView.tx * dpr, outView.ty * dpr);
  gl.uniform2f(u.uRect, geo.rectW, geo.rectH);
  gl.uniform4f(u.uExt, geo.u0, geo.v0, geo.u1, geo.v1);
  gl.uniform2f(u.uSrc, S.srcW, S.srcH);
  const H = m.H;
  gl.uniformMatrix3fv(u.uH, false, new Float32Array([H[0], H[3], H[6], H[1], H[4], H[7], H[2], H[5], H[8]]));
  gl.uniform2fv(u.uD, new Float32Array(m.D));
  const bg = viewerBgRGB();
  gl.uniform3f(u.uBg, bg[0], bg[1], bg[2]);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

// ---- CPU fallback ------------------------------------------------------------
function cpuSmallSource() {
  const c = PV.cpu;
  if (c.srcKey === S.srcVersion && c.small) return c.small;
  const k = Math.min(1, 1100 / Math.max(S.srcW, S.srcH));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(S.srcW * k)); cv.height = Math.max(1, Math.round(S.srcH * k));
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(S.src, 0, 0, cv.width, cv.height);
  c.small = { data: g.getImageData(0, 0, cv.width, cv.height).data, width: cv.width, height: cv.height, kx: cv.width / S.srcW, ky: cv.height / S.srcH };
  c.srcKey = S.srcVersion;
  return c.small;
}

function cpuRender(geo) {
  const c = PV.cpu;
  const key = JSON.stringify([S.srcVersion, S.corners, S.midsOn && S.mids, geo]);
  if (key === c.key && c.img) return;
  const small = cpuSmallSource();
  const k = Math.min(1, 900 / geo.totalW, 900 / geo.totalH);
  const w = Math.max(2, Math.round(geo.totalW * k)), h = Math.max(2, Math.round(geo.totalH * k));
  const data = RQCore.render({
    src: small, corners: S.corners, mids: S.midsOn ? S.mids : null,
    outW: w, outH: h, u0: geo.u0, v0: geo.v0, u1: geo.u1, v1: geo.v1, rowStart: 0, rowEnd: h,
    interp: 'bilinear', ss: 1, edge: 'clamp', bg: [255, 255, 255, 255], srcScaleX: small.kx, srcScaleY: small.ky,
  });
  const cv = c.img || document.createElement('canvas');
  cv.width = w; cv.height = h;
  cv.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
  c.img = cv; c.key = key;
}

function drawOutCPU(geo) {
  const cv = PV.cpuCanvas, view = outView;
  const dpr = sizeCanvas(cv, view);
  const g = cv.getContext('2d');
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, cv.width, cv.height);
  cpuRender(geo);
  g.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.tx, dpr * view.ty);
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.fillStyle = '#fff'; g.fillRect(-geo.padL, -geo.padT, geo.totalW, geo.totalH);
  g.drawImage(PV.cpu.img, -geo.padL, -geo.padT, geo.totalW, geo.totalH);
}

// ---- common ------------------------------------------------------------------
function drawOut() {
  const has = !!(S.src && S.mapping);
  $('#outEmpty').style.display = has ? 'none' : 'flex';
  PV.glCanvas.style.display = has && PV.useGL ? 'block' : 'none';
  PV.cpuCanvas.style.display = has && !PV.useGL ? 'block' : 'none';
  if (!has) { $('#outZoom').textContent = ''; return; }
  const geo = outGeom();
  // keep the framing when only the export width changes
  if (PV.lastW && PV.lastW !== geo.rectW && !outView.auto) outView.scale *= PV.lastW / geo.rectW;
  PV.lastW = geo.rectW;
  outView.setContent(-geo.padL, -geo.padT, geo.totalW, geo.totalH);
  if (outView.auto) outView.fit();
  if (PV.useGL && !PV.lost) {
    try { drawOutGL(geo); }
    catch (e) { console.warn('RectiQuadCrop: WebGL draw failed, switching to CPU preview –', e); PV.useGL = false; return drawOut(); }
  } else if (!PV.useGL) {
    drawOutCPU(geo);
  }
  $('#outZoom').textContent = Math.round(outView.scale * 100) + '%';
}

function initPreview() {
  PV.el = $('#outView');
  PV.glCanvas = $('#outGL');
  PV.cpuCanvas = $('#out2D');
  outView.el = PV.el;
  PV.useGL = initGL();
  PV.glCanvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); PV.lost = true; });
  PV.glCanvas.addEventListener('webglcontextrestored', () => { PV.lost = false; PV.useGL = initGL(); requestDraw(); });
  attachPanZoom(PV.el, outView, requestDraw, () => !!(S.src && S.mapping));
  $('#btnOutFit').addEventListener('click', () => { outView.fit(); requestDraw(); });
  $('#btnOut100').addEventListener('click', () => { outView.setScaleCentered(1); requestDraw(); });
  $('#btnOutIn').addEventListener('click', () => { outView.zoomAt(outView.cw / 2, outView.ch / 2, 1.3); requestDraw(); });
  $('#btnOutOut').addEventListener('click', () => { outView.zoomAt(outView.cw / 2, outView.ch / 2, 1 / 1.3); requestDraw(); });
}
