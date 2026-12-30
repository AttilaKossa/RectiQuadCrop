/* RectiQuadCrop - binary file-format helpers (globalThis.RQIO).
 * Classic script, no dependencies; runs in browsers and in Node.
 * Parsers are defensive: every read is bounds-checked, loops are capped,
 * and bad or truncated input yields null instead of an exception. */
(function () {
  'use strict';

  // ---------------------------------------------------------------- bytes

  function toU8(x) {
    if (x instanceof Uint8Array) return x;
    if (x instanceof ArrayBuffer) return new Uint8Array(x);
    if (x && ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
    return null;
  }

  // Out-of-range indices read as 0 (undefined coerces to 0), so these never throw.
  const be16 = (b, o) => (b[o] << 8) | b[o + 1];
  const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const le16 = (b, o) => b[o] | (b[o + 1] << 8);
  const le24 = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
  const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

  function hasAscii(b, o, s) {
    if (o < 0 || o + s.length > b.length) return false;
    for (let i = 0; i < s.length; i++) if (b[o + i] !== s.charCodeAt(i)) return false;
    return true;
  }

  function ascii(b, o, n) {
    let s = '';
    for (let i = o; i < o + n && i < b.length; i++) s += String.fromCharCode(b[i]);
    return s;
  }

  function latin1(s) {
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xFF;
    return u;
  }

  const isJpeg = (b) => b.length >= 4 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF;
  const EXIF_ID = 'Exif\0\0';

  // ----------------------------------------------------------------- JPEG

  // Calls fn(marker, pos, len) for every length-carrying segment before the
  // scan data. pos = offset of the FF byte, len = value of the length field.
  // fn may return true to stop early.
  function walkJpeg(b, fn) {
    let pos = 2;
    for (let i = 0; i < 4096; i++) {
      while (pos + 1 < b.length && b[pos] === 0xFF && b[pos + 1] === 0xFF) pos++; // fill bytes
      if (pos + 4 > b.length || b[pos] !== 0xFF) return;
      const m = b[pos + 1];
      if (m === 0xD9 || m === 0xDA) return;                                    // EOI / SOS
      if (m === 0x01 || (m >= 0xD0 && m <= 0xD8)) { pos += 2; continue; }      // standalone
      const len = be16(b, pos + 2);
      if (len < 2) return;
      if (fn(m, pos, len) === true) return;
      pos += 2 + len;
    }
  }

  // First frame header: { precision, width, height, components } or null.
  function jpegSof(b) {
    let r = null;
    walkJpeg(b, (m, pos, len) => {
      if (m < 0xC0 || m > 0xCF || m === 0xC4 || m === 0xC8 || m === 0xCC) return false;
      if (len >= 8 && pos + 10 <= b.length) {
        r = { precision: b[pos + 4], height: be16(b, pos + 5), width: be16(b, pos + 7), components: b[pos + 9] };
      }
      return true;
    });
    return r;
  }

  // ------------------------------------------------------- ISO BMFF (HEIF)

  // Child boxes inside [start, end): { type, start (payload), end }.
  function isoBoxes(b, start, end) {
    const out = [];
    end = Math.min(end, b.length);
    let pos = start;
    while (out.length < 1024 && pos + 8 <= end) {
      let size = be32(b, pos), head = 8;
      if (size === 1) {
        if (pos + 16 > end) break;
        size = be32(b, pos + 8) * 4294967296 + be32(b, pos + 12);
        head = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (size < head) break;
      out.push({ type: ascii(b, pos + 4, 4), start: pos + head, end: Math.min(pos + size, end) });
      pos += size;
    }
    return out;
  }

  const findBox = (list, type) => list.find((x) => x.type === type) || null;

  function heifType(b) {
    if (!hasAscii(b, 4, 'ftyp') || b.length < 12) return null;
    const end = Math.min(b.length, Math.max(be32(b, 0), 16), 1024);
    const brands = [ascii(b, 8, 4)];
    for (let p = 16; p + 4 <= end; p += 4) brands.push(ascii(b, p, 4));
    if (brands.some((x) => x === 'avif' || x === 'avis')) return 'avif';
    if (brands.some((x) => /^(hei[cxms]|hev[cxms]|mif1|msf1)$/.test(x))) return 'heic';
    return null;
  }

  // Stored size of the primary item: the 'ispe' property associated with it
  // (pitm + ipma), else simply the first 'ispe' in the property container.
  function heifSize(b) {
    const meta = findBox(isoBoxes(b, 0, b.length), 'meta');
    if (!meta) return null;
    const kids = isoBoxes(b, meta.start + 4, meta.end);          // meta is a FullBox
    const iprp = findBox(kids, 'iprp');
    if (!iprp) return null;
    const pk = isoBoxes(b, iprp.start, iprp.end);
    const ipco = findBox(pk, 'ipco');
    if (!ipco) return null;
    const props = isoBoxes(b, ipco.start, ipco.end);
    const dims = (p) => (p && p.type === 'ispe' && p.start + 12 <= p.end
      ? [be32(b, p.start + 4), be32(b, p.start + 8)] : null);

    const pitm = findBox(kids, 'pitm'), ipma = findBox(pk, 'ipma');
    if (pitm && ipma && pitm.start + 6 <= pitm.end) {
      const primary = b[pitm.start] === 0 ? be16(b, pitm.start + 4) : be32(b, pitm.start + 4);
      let p = ipma.start;
      const ver = b[p], wide = b[p + 3] & 1, n = Math.min(be32(b, p + 4), 4096);
      p += 8;
      for (let i = 0; i < n && p < ipma.end; i++) {
        const id = ver < 1 ? be16(b, p) : be32(b, p);
        p += ver < 1 ? 2 : 4;
        const cnt = b[p++] || 0;
        for (let j = 0; j < cnt && p < ipma.end; j++) {
          const idx = wide ? be16(b, p) & 0x7FFF : b[p] & 0x7F;      // 1-based
          p += wide ? 2 : 1;
          const d = id === primary ? dims(props[idx - 1]) : null;
          if (d) return d;
        }
      }
    }
    return dims(findBox(props, 'ispe'));
  }

  // ----------------------------------------------------------------- TIFF

  const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

  function tiffOpen(t) {
    if (!t || t.length < 8) return null;
    const le = t[0] === 0x49 && t[1] === 0x49, be = t[0] === 0x4D && t[1] === 0x4D;
    if (!le && !be) return null;
    const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
    if (dv.getUint16(2, le) !== 42) return null;
    return { b: t, dv, le, n: t.length };
  }

  // Map tag -> { type, count, pos } for entries whose value lies fully inside the block.
  function readIfd(T, off) {
    const map = new Map();
    if (!(off >= 8) || off + 2 > T.n) return map;
    const count = Math.min(T.dv.getUint16(off, T.le), 512);
    for (let i = 0; i < count; i++) {
      const e = off + 2 + i * 12;
      if (e + 12 > T.n) break;
      const tag = T.dv.getUint16(e, T.le), type = T.dv.getUint16(e + 2, T.le);
      const cnt = T.dv.getUint32(e + 4, T.le);
      const total = (TYPE_SIZE[type] || 0) * cnt;
      if (!total) continue;
      const pos = total <= 4 ? e + 8 : T.dv.getUint32(e + 8, T.le);
      if (pos + total > T.n) continue;
      if (!map.has(tag)) map.set(tag, { type, count: cnt, pos });
    }
    return map;
  }

  // First value of a numeric entry (rationals as a quotient), or null.
  function ifdNum(T, e) {
    if (!e) return null;
    const dv = T.dv, le = T.le, p = e.pos;
    switch (e.type) {
      case 1: case 7: return dv.getUint8(p);
      case 6: return dv.getInt8(p);
      case 3: return dv.getUint16(p, le);
      case 8: return dv.getInt16(p, le);
      case 4: return dv.getUint32(p, le);
      case 9: return dv.getInt32(p, le);
      case 5: { const d = dv.getUint32(p + 4, le); return d ? dv.getUint32(p, le) / d : null; }
      case 10: { const d = dv.getInt32(p + 4, le); return d ? dv.getInt32(p, le) / d : null; }
      case 11: return dv.getFloat32(p, le);
      case 12: return dv.getFloat64(p, le);
      default: return null;
    }
  }

  function ifdStr(T, e) {
    if (!e || (e.type !== 2 && e.type !== 1 && e.type !== 7)) return null;
    const u = T.b.subarray(e.pos, e.pos + Math.min(e.count, 1024));
    let s;
    try {
      s = new TextDecoder('utf-8', { fatal: true }).decode(u);
    } catch (err) {
      s = ascii(u, 0, u.length);                                   // not UTF-8: take as Latin-1
    }
    s = s.replace(/^[\s\0]+/, '');
    const z = s.indexOf('\0');
    return (z >= 0 ? s.slice(0, z) : s).trim() || null;
  }

  // Locates the TIFF block that carries the EXIF data.
  function findTiff(b) {
    if (isJpeg(b)) {
      let t = null;
      walkJpeg(b, (m, pos, len) => {
        if (m !== 0xE1 || !hasAscii(b, pos + 4, EXIF_ID)) return false;
        t = b.subarray(pos + 10, Math.min(pos + 2 + len, b.length));
        return true;
      });
      return t;
    }
    if (hasAscii(b, 0, '\x89PNG\r\n\x1a\n')) {
      let pos = 8;
      for (let i = 0; i < 100000 && pos + 12 <= b.length; i++) {
        const len = be32(b, pos);
        if (hasAscii(b, pos + 4, 'eXIf')) return b.subarray(pos + 8, Math.min(pos + 8 + len, b.length));
        if (hasAscii(b, pos + 4, 'IEND')) break;
        pos += 12 + len;
      }
      return null;
    }
    if (hasAscii(b, 0, 'RIFF') && hasAscii(b, 8, 'WEBP')) {
      let pos = 12;
      for (let i = 0; i < 100000 && pos + 8 <= b.length; i++) {
        const len = le32(b, pos + 4);
        if (hasAscii(b, pos, 'EXIF')) {
          const t = b.subarray(pos + 8, Math.min(pos + 8 + len, b.length));
          return hasAscii(t, 0, EXIF_ID) ? t.subarray(6) : t;
        }
        pos += 8 + len + (len & 1);
      }
      return null;
    }
    if (hasAscii(b, 0, 'II*\0') || hasAscii(b, 0, 'MM\0*')) return b;
    return null;
  }

  // ----------------------------------------------------------- sniffImage

  function sniffImage(bytes) {
    try {
      const b = toU8(bytes);
      if (!b || b.length < 4) return null;
      const mk = (type, mime, w, h) => {
        const ok = w > 0 && h > 0;
        return { type, mime, width: ok ? w : null, height: ok ? h : null };
      };

      if (isJpeg(b)) {
        const f = jpegSof(b);
        return mk('jpeg', 'image/jpeg', f && f.width, f && f.height);
      }
      if (hasAscii(b, 0, '\x89PNG\r\n\x1a\n')) {
        const ok = b.length >= 24 && hasAscii(b, 12, 'IHDR');
        return mk('png', 'image/png', ok && be32(b, 16), ok && be32(b, 20));
      }
      if (hasAscii(b, 0, 'GIF87a') || hasAscii(b, 0, 'GIF89a')) {
        const ok = b.length >= 10;
        return mk('gif', 'image/gif', ok && le16(b, 6), ok && le16(b, 8));
      }
      if (hasAscii(b, 0, 'RIFF') && hasAscii(b, 8, 'WEBP')) {
        let w = 0, h = 0;
        if (hasAscii(b, 12, 'VP8X') && b.length >= 30) {
          w = le24(b, 24) + 1; h = le24(b, 27) + 1;
        } else if (hasAscii(b, 12, 'VP8L') && b.length >= 25 && b[20] === 0x2F) {
          const v = le32(b, 21);
          w = (v & 0x3FFF) + 1; h = ((v >>> 14) & 0x3FFF) + 1;
        } else if (hasAscii(b, 12, 'VP8 ') && b.length >= 30 && hasAscii(b, 23, '\x9d\x01\x2a')) {
          w = le16(b, 26) & 0x3FFF; h = le16(b, 28) & 0x3FFF;
        }
        return mk('webp', 'image/webp', w, h);
      }
      const heif = heifType(b);
      if (heif) {
        const d = heifSize(b);
        return mk(heif, 'image/' + heif, d && d[0], d && d[1]);
      }
      if (hasAscii(b, 0, 'II*\0') || hasAscii(b, 0, 'MM\0*')) {
        const T = tiffOpen(b);
        const ifd = T ? readIfd(T, T.dv.getUint32(4, T.le)) : new Map();
        return mk('tiff', 'image/tiff', T && ifdNum(T, ifd.get(256)), T && ifdNum(T, ifd.get(257)));
      }
      // 'BM' alone is a weak signature, so also require a known DIB header size.
      if (b[0] === 0x42 && b[1] === 0x4D && b.length >= 18) {
        const dib = le32(b, 14);
        if ([12, 16, 40, 52, 56, 64, 108, 124].indexOf(dib) < 0) return null;
        if (b.length < 26) return mk('bmp', 'image/bmp', 0, 0);
        if (dib === 12) return mk('bmp', 'image/bmp', le16(b, 18), le16(b, 20));
        return mk('bmp', 'image/bmp', le32(b, 18) | 0, Math.abs(le32(b, 22) | 0)); // height < 0: top-down
      }
      return null;
    } catch (err) {
      return null;
    }
  }

  // ------------------------------------------------------------ parseExif

  function parseExif(bytes) {
    try {
      const b = toU8(bytes);
      const T = b && tiffOpen(findTiff(b));
      if (!T) return null;
      const out = {};
      const str = (key, ifd, tag) => { const s = ifdStr(T, ifd.get(tag)); if (s) out[key] = s; };
      const num = (key, ifd, tag) => {
        const v = ifdNum(T, ifd.get(tag));
        if (typeof v === 'number' && isFinite(v) && v > 0) out[key] = v;
      };

      const ifd0 = readIfd(T, T.dv.getUint32(4, T.le));
      const exifPtr = ifdNum(T, ifd0.get(0x8769));
      const ex = exifPtr > 0 ? readIfd(T, exifPtr) : new Map();

      const ori = ifdNum(T, ifd0.get(0x0112));
      if (Number.isInteger(ori) && ori >= 1 && ori <= 8) out.orientation = ori;
      str('make', ifd0, 0x010F);
      str('model', ifd0, 0x0110);
      str('software', ifd0, 0x0131);
      str('dateTime', ifd0, 0x0132);
      str('dateTimeOriginal', ex, 0x9003);
      str('offsetTimeOriginal', ex, 0x9011);
      num('exposureTime', ex, 0x829A);
      num('fNumber', ex, 0x829D);
      num('iso', ex, 0x8827);
      num('focalLength', ex, 0x920A);
      num('focalLength35', ex, 0xA405);
      str('lensModel', ex, 0xA434);
      num('pixelXDimension', ex, 0xA002);
      num('pixelYDimension', ex, 0xA003);
      out.hasGps = ifdNum(T, ifd0.get(0x8825)) > 0;
      return out;
    } catch (err) {
      return null;
    }
  }

  // ----------------------------------------------------- buildExifSegment

  // Positive number -> [numerator, denominator] in "camera-like" form
  // (1/N for short exposures, otherwise a power-of-ten denominator).
  function toRational(x) {
    const MAX = 0xFFFFFFFF;
    if (typeof x !== 'number' || !isFinite(x) || x <= 0 || x > MAX) return null;
    const close = (v) => Math.abs(v - x) <= x * 1e-6;
    if (x < 1) {
      const r = Math.round(1 / x);
      if (r > MAX) return null;
      if (close(1 / r)) return [1, r];
    }
    let d = 1;
    for (; d <= 1e6; d *= 10) {
      const n = Math.round(x * d);
      if (n > MAX) break;
      if (n > 0 && close(n / d)) return [n, d];
    }
    d = 1e9;                                           // last resort: finest decimal that fits
    while (d > 1 && x * d > MAX) d /= 10;
    return [Math.round(x * d), d];
  }

  function buildExifSegment(meta) {
    const m = meta || {};
    const posNum = (v) => typeof v === 'number' && isFinite(v) && v > 0;
    const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    const entry = (tag, type, count, data) => ({ tag, type, count, data, off: 0 });

    const str = (tag, v, maxBytes) => {
      if (typeof v !== 'string') return null;
      let u = new TextEncoder().encode(v.replace(/[\0-\x1f\x7f]/g, ' ').trim());
      let n = Math.min(u.length, maxBytes || 255);
      while (n > 0 && n < u.length && (u[n] & 0xC0) === 0x80) n--;   // do not split a UTF-8 sequence
      if (!n) return null;
      const d = new Uint8Array(n + 1);                               // + NUL terminator
      d.set(u.subarray(0, n));
      return entry(tag, 2, n + 1, d);
    };
    const pattern = (tag, v, re) => (typeof v === 'string' && re.test(v) ? str(tag, v) : null);
    const short = (tag, v) => (posNum(v) ? entry(tag, 3, 1, u32(Math.min(Math.round(v), 0xFFFF))) : null);
    const long = (tag, v) => (posNum(v) ? entry(tag, 4, 1, u32(Math.min(Math.round(v), 0xFFFFFFFF))) : null);
    const rational = (tag, v) => {
      const r = toRational(v);
      return r ? entry(tag, 5, 1, u32(r[0]).concat(u32(r[1]))) : null;
    };
    const DATE = /^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$/, ZONE = /^[+-]\d\d:\d\d$/;
    const byTag = (a, c) => a.tag - c.tag;

    const exifPtr = entry(0x8769, 4, 1, [0, 0, 0, 0]);
    const ifd0 = [
      str(0x010F, m.make),
      str(0x0110, m.model),
      entry(0x0112, 3, 1, [1, 0, 0, 0]),                             // Orientation = 1
      str(0x0131, m.software),
      pattern(0x0132, m.dateTime, DATE),
      exifPtr
    ].filter(Boolean).sort(byTag);
    const exif = [
      rational(0x829A, m.exposureTime),
      rational(0x829D, m.fNumber),
      short(0x8827, m.iso),
      entry(0x9000, 7, 4, [0x30, 0x32, 0x33, 0x32]),                 // ExifVersion "0232"
      pattern(0x9003, m.dateTimeOriginal, DATE),
      pattern(0x9011, m.offsetTimeOriginal, ZONE),
      rational(0x920A, m.focalLength),
      long(0xA002, m.pixelXDimension),
      long(0xA003, m.pixelYDimension),
      short(0xA405, m.focalLength35),
      str(0xA434, m.lensModel)
    ].filter(Boolean).sort(byTag);

    // Layout: header(8) | IFD0 | IFD0 values | ExifIFD | ExifIFD values.
    let p = 8;
    const place = (ifd) => {
      const at = p;
      p += 2 + ifd.length * 12 + 4;
      for (const e of ifd) {
        if (e.data.length <= 4) continue;
        p += p & 1;                                                  // even offsets
        e.off = p;
        p += e.data.length;
      }
      p += p & 1;
      return at;
    };
    const ifd0At = place(ifd0);
    const exifAt = place(exif);
    exifPtr.data = u32(exifAt);

    const out = new Uint8Array(10 + p);
    out.set([0xFF, 0xE1, (p + 8) >> 8, (p + 8) & 255]);              // length counts itself + id + TIFF
    out.set(latin1(EXIF_ID), 4);
    const t = out.subarray(10);
    const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
    t.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);                          // "II", 42, IFD0 at 8
    const write = (ifd, at) => {
      dv.setUint16(at, ifd.length, true);
      ifd.forEach((e, i) => {
        const o = at + 2 + i * 12;
        dv.setUint16(o, e.tag, true);
        dv.setUint16(o + 2, e.type, true);
        dv.setUint32(o + 4, e.count, true);
        if (e.off) { dv.setUint32(o + 8, e.off, true); t.set(e.data, e.off); } else t.set(e.data, o + 8);
      });
      // next-IFD pointer stays 0
    };
    write(ifd0, ifd0At);
    write(exif, exifAt);
    return out;
  }

  // ----------------------------------------------------------- insertExif

  // segment may be null: then an existing Exif segment is only removed.
  function insertExif(jpegBytes, segment) {
    const b = toU8(jpegBytes);
    if (!b || !isJpeg(b)) return jpegBytes;
    let seg = toU8(segment);
    if (!seg || seg.length < 4 || seg[0] !== 0xFF || seg[1] !== 0xE1 || be16(seg, 2) !== seg.length - 2) {
      seg = new Uint8Array(0);                                       // never splice in a malformed segment
    }

    let insertAt = 2, leading = true;
    const cuts = [];
    walkJpeg(b, (m, pos, len) => {
      const end = pos + 2 + len;
      if (end > b.length) return true;
      if (leading && m === 0xE0) insertAt = end; else leading = false;
      if (m === 0xE1 && hasAscii(b, pos + 4, EXIF_ID)) cuts.push([pos, end]);
      return false;
    });

    const removed = cuts.reduce((s, c) => s + c[1] - c[0], 0);
    const out = new Uint8Array(b.length - removed + seg.length);
    let o = 0;
    const put = (u) => { out.set(u, o); o += u.length; };
    put(b.subarray(0, insertAt));
    put(seg);
    let from = insertAt;
    for (const c of cuts) { put(b.subarray(from, c[0])); from = c[1]; }
    put(b.subarray(from));
    return out;
  }

  // ------------------------------------------------------------- buildPdf

  function pdfNum(x) {
    const s = x.toFixed(3).replace(/\.?0+$/, '');
    return s === '-0' ? '0' : s;
  }

  // ASCII -> escaped literal string; anything else -> UTF-16BE hex string with BOM.
  function pdfString(v) {
    const s = String(v);
    if (/^[\x20-\x7e]*$/.test(s)) return '(' + s.replace(/[\\()]/g, '\\$&') + ')';
    let h = 'FEFF';
    for (let i = 0; i < s.length; i++) h += ('000' + s.charCodeAt(i).toString(16)).slice(-4).toUpperCase();
    return '<' + h + '>';
  }

  // D:YYYYMMDDHHmmSS in local time, followed by the UTC offset (+HH'mm' or Z).
  function pdfDate(d) {
    if (!d || typeof d.getTime !== 'function' || isNaN(d.getTime())) d = new Date();
    const p = (n) => (n < 10 ? '0' : '') + n;
    const tz = -d.getTimezoneOffset(), a = Math.abs(tz);
    return 'D:' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) +
      p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) +
      (tz === 0 ? 'Z' : (tz < 0 ? '-' : '+') + p(Math.floor(a / 60)) + "'" + p(a % 60) + "'");
  }

  // Returns null when opts.jpeg is not a JPEG with a readable frame header.
  function buildPdf(opts) {
    const o = opts || {};
    const jpeg = toU8(o.jpeg);
    const sof = jpeg && isJpeg(jpeg) ? jpegSof(jpeg) : null;
    if (!sof || !sof.width || !sof.height) return null;
    const pos = (v, dflt) => (typeof v === 'number' && isFinite(v) && v > 0 ? v : dflt);

    const pageW = pos(o.pageW, 595.28), pageH = pos(o.pageH, 841.89);
    const imgW = pos(o.imgW, sof.width), imgH = pos(o.imgH, sof.height);
    let margin = typeof o.margin === 'number' && o.margin >= 0 ? o.margin : 24;
    margin = Math.min(margin, Math.min(pageW, pageH) * 0.45);        // always leave room for the image

    // Fit inside the margins, centred horizontally, flush with the top margin.
    const scale = Math.min((pageW - 2 * margin) / imgW, (pageH - 2 * margin) / imgH);
    const w = imgW * scale, h = imgH * scale;
    const x = (pageW - w) / 2, y = pageH - margin - h;

    const gray = sof.components === 1, cmyk = sof.components === 4;
    const space = gray ? '/DeviceGray' : cmyk ? '/DeviceCMYK /Decode [1 0 1 0 1 0 1 0]' : '/DeviceRGB';
    const content = 'q ' + [w, 0, 0, h, x, y].map(pdfNum).join(' ') + ' cm /Im0 Do Q';

    let info = '<<';
    [['Title', o.title], ['Author', o.author], ['Creator', o.creator], ['Producer', o.producer]]
      .forEach((kv) => { if (kv[1] != null && kv[1] !== '') info += ' /' + kv[0] + ' ' + pdfString(kv[1]); });
    info += ' /CreationDate (' + pdfDate(o.date) + ') >>';

    const parts = [], offsets = [];
    let len = 0;
    const put = (v) => { const u = typeof v === 'string' ? latin1(v) : v; parts.push(u); len += u.length; };
    const obj = (n, body) => { offsets[n] = len; put(n + ' 0 obj\n' + body + '\nendobj\n'); };

    put('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');                            // binary marker comment
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pdfNum(pageW) + ' ' + pdfNum(pageH) + ']' +
      ' /Resources << /ProcSet [/PDF ' + (gray ? '/ImageB' : '/ImageC') + '] /XObject << /Im0 4 0 R >> >>' +
      ' /Contents 5 0 R >>');
    offsets[4] = len;
    put('4 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + sof.width + ' /Height ' + sof.height +
      ' /ColorSpace ' + space + ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.length +
      ' >>\nstream\n');
    put(jpeg);
    put('\nendstream\nendobj\n');
    obj(5, '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
    obj(6, info);

    const xrefAt = len;
    let xref = 'xref\n0 7\n0000000000 65535 f \n';                    // 20-byte entries
    for (let n = 1; n <= 6; n++) xref += ('000000000' + offsets[n]).slice(-10) + ' 00000 n \n';
    put(xref + 'trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n' + xrefAt + '\n%%EOF\n');

    const out = new Uint8Array(len);
    let at = 0;
    for (const u of parts) { out.set(u, at); at += u.length; }
    return out;
  }

  // ----------------------------------------------------------- formatting

  function formatBytes(n) {
    n = Number(n);
    if (!isFinite(n) || n < 0) return '';
    const units = ['B', 'kB', 'MB', 'GB'];
    let i = 0;
    while (n >= 1023.5 && i < 3) { n /= 1024; i++; }
    if (i === 0) return Math.round(n) + ' B';
    return n.toFixed(n < 9.995 ? 2 : n < 99.95 ? 1 : 0) + ' ' + units[i];
  }

  function formatExifDate(s) {
    const m = typeof s === 'string' ? /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)$/.exec(s) : null;
    return m ? m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] : s;
  }

  globalThis.RQIO = {
    sniffImage, parseExif, buildExifSegment, insertExif, buildPdf, formatBytes, formatExifDate
  };
})();
