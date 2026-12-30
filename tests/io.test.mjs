// Tests for src/io.js (RQIO). Run with: node tests/io.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ioPath = path.join(here, '..', 'src', 'io.js');
const samplePath = path.join(here, 'fixture.jpg');

const source = fs.readFileSync(ioPath, 'utf8');
vm.runInThisContext(source, { filename: ioPath });
const RQIO = globalThis.RQIO;
const sample = fs.existsSync(samplePath) ? new Uint8Array(fs.readFileSync(samplePath)) : null;

// ------------------------------------------------------------- mini harness
let passed = 0, failed = 0, skipped = 0;
const notes = [];
function test(name, fn, needsSample) {
  if (needsSample && !sample) { skipped++; console.log('SKIP  ' + name + ' (fixture.jpg missing)'); return; }
  try {
    fn();
    passed++;
    console.log('PASS  ' + name);
  } catch (err) {
    failed++;
    console.log('FAIL  ' + name + '\n      ' + String(err && err.message || err).split('\n').join('\n      '));
  }
}

// ------------------------------------------------------------------ helpers
const str = (s) => Array.from(s, (c) => c.charCodeAt(0));
const u8 = (...parts) => Uint8Array.from(parts.flat(Infinity));
const be16 = (v) => [(v >> 8) & 255, v & 255];
const be32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const le16 = (v) => [v & 255, (v >> 8) & 255];
const le24 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255];
const le32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const box = (type, ...payload) => { const p = payload.flat(Infinity); return [be32(p.length + 8), str(type), p]; };
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));

// A big-endian TIFF/EXIF block built by hand, independent of io.js.
function bigEndianTiff() {
  const e = (tag, type, count, value4) => [be16(tag), be16(type), be32(count), value4];
  // header 8 | IFD0 (5 entries) 8..74 | "Canon\0" 74..80 | ExifIFD (4 entries) 80..134 | data 134..
  const ifd0 = [be16(5),
    e(0x010F, 2, 6, be32(74)),              // Make (out of line)
    e(0x0110, 2, 4, str('X1\0\0')),         // Model (inline)
    e(0x0112, 3, 1, [be16(6), 0, 0]),       // Orientation 6
    e(0x8769, 4, 1, be32(80)),              // ExifIFD
    e(0x8825, 4, 1, be32(200)),             // GPS IFD pointer
    be32(0)];
  const exif = [be16(4),
    e(0x829A, 5, 1, be32(134)),             // ExposureTime 1/250
    e(0x8827, 3, 1, [be16(400), 0, 0]),     // ISO 400
    e(0x9003, 2, 20, be32(142)),            // DateTimeOriginal
    e(0x920A, 5, 1, be32(162)),             // FocalLength 85/1
    be32(0)];
  const t = u8(str('MM'), be16(42), be32(8), ifd0, str('Canon\0'), exif,
    be32(1), be32(250), str('2021:03:04 05:06:07\0'), be32(85), be32(1));
  assert.equal(t.length, 170);
  return t;
}
const BE_EXPECT = {
  orientation: 6, make: 'Canon', model: 'X1', dateTimeOriginal: '2021:03:04 05:06:07',
  exposureTime: 1 / 250, iso: 400, focalLength: 85, hasGps: true
};
const exifApp1 = (tiff) => [0xFF, 0xE1, be16(tiff.length + 8), str('Exif\0\0'), Array.from(tiff)];

// Independent structural walk of a little-endian TIFF IFD written by buildExifSegment.
function checkIfd(tiff, off) {
  const dv = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
  const n = dv.getUint16(off, true);
  const tags = new Map();
  let prev = -1;
  for (let i = 0; i < n; i++) {
    const e = off + 2 + i * 12;
    const tag = dv.getUint16(e, true), type = dv.getUint16(e + 2, true), count = dv.getUint32(e + 4, true);
    assert.ok(tag > prev, 'tags ascending at 0x' + tag.toString(16));
    prev = tag;
    assert.ok(sizes[type], 'known type for tag 0x' + tag.toString(16));
    const total = sizes[type] * count;
    let pos = e + 8;
    if (total > 4) {
      pos = dv.getUint32(e + 8, true);
      assert.equal(pos % 2, 0, 'even value offset for tag 0x' + tag.toString(16));
      assert.ok(pos >= off + 2 + n * 12 + 4 && pos + total <= tiff.length, 'value inside block');
    }
    if (type === 2) assert.equal(tiff[pos + count - 1], 0, 'NUL-terminated string');
    tags.set(tag, { type, count, pos });
  }
  assert.equal(dv.getUint32(off + 2 + n * 12, true), 0, 'no next IFD');
  return tags;
}

// --------------------------------------------------------------- the tests

test('io.js is a classic script that defines RQIO and is safe to inline', () => {
  for (const k of ['sniffImage', 'parseExif', 'buildExifSegment', 'insertExif', 'buildPdf', 'formatBytes', 'formatExifDate']) {
    assert.equal(typeof RQIO[k], 'function', k);
  }
  assert.ok(!/<\/script/i.test(source), 'no closing script tag sequence');
  assert.ok(!/<!--/.test(source), 'no HTML comment opener');
  assert.ok(!/\b(import|export|require)\b\s*[({'"]/.test(source), 'no module syntax');
  assert.ok(/^\s*\/\*[\s\S]*?\*\/\s*\(function \(\) \{\s*'use strict';/.test(source), 'strict IIFE');
});

test('sniffImage: fixture.jpg from its first 1 MB', () => {
  assert.deepEqual(RQIO.sniffImage(sample.subarray(0, 1 << 20)),
    { type: 'jpeg', mime: 'image/jpeg', width: 480, height: 300 });
}, true);

test('sniffImage: hand-built PNG, GIF, BMP headers', () => {
  const png = u8(0x89, str('PNG\r\n'), 0x1A, 0x0A, be32(13), str('IHDR'), be32(640), be32(480), 8, 6, 0, 0, 0);
  assert.deepEqual(RQIO.sniffImage(png), { type: 'png', mime: 'image/png', width: 640, height: 480 });
  assert.deepEqual(RQIO.sniffImage(png.subarray(0, 12)), { type: 'png', mime: 'image/png', width: null, height: null });

  const gif = u8(str('GIF89a'), le16(320), le16(200), 0x80, 0, 0);
  assert.deepEqual(RQIO.sniffImage(gif), { type: 'gif', mime: 'image/gif', width: 320, height: 200 });

  const bmp = u8(str('BM'), le32(1000), le32(0), le32(54), le32(40), le32(800), le32(-600 >>> 0), le16(1), le16(24));
  assert.deepEqual(RQIO.sniffImage(bmp), { type: 'bmp', mime: 'image/bmp', width: 800, height: 600 });
  const bmpCore = u8(str('BM'), le32(1000), le32(0), le32(26), le32(12), le16(100), le16(50), le16(1), le16(24));
  assert.deepEqual(RQIO.sniffImage(bmpCore), { type: 'bmp', mime: 'image/bmp', width: 100, height: 50 });
});

test('sniffImage: WebP VP8X, VP8L and VP8', () => {
  const riff = (...chunk) => { const c = chunk.flat(Infinity); return u8(str('RIFF'), le32(c.length + 4), str('WEBP'), c); };
  const want = (w, h) => ({ type: 'webp', mime: 'image/webp', width: w, height: h });
  assert.deepEqual(RQIO.sniffImage(riff(str('VP8X'), le32(10), 0x08, 0, 0, 0, le24(1999), le24(999))), want(2000, 1000));
  const bits = ((300 - 1) | ((200 - 1) << 14)) >>> 0;
  assert.deepEqual(RQIO.sniffImage(riff(str('VP8L'), le32(5), 0x2F, le32(bits))), want(300, 200));
  assert.deepEqual(RQIO.sniffImage(riff(str('VP8 '), le32(10), 0x10, 0x02, 0x00, 0x9D, 0x01, 0x2A, le16(176), le16(144))), want(176, 144));
  assert.deepEqual(RQIO.sniffImage(riff(str('VP8X'), le32(10))), want(null, null));
});

test('sniffImage: AVIF / HEIC via ftyp, dimensions from ispe', () => {
  const ispe = (w, h) => box('ispe', be32(0), be32(w), be32(h));
  const avif = u8(box('ftyp', str('avif'), be32(0), str('mif1miaf')),
    box('meta', be32(0), box('iprp', box('ipco', box('colr', str('nclx'), 0, 1, 0, 1, 0, 1, 0), ispe(1920, 1080)))));
  assert.deepEqual(RQIO.sniffImage(avif), { type: 'avif', mime: 'image/avif', width: 1920, height: 1080 });

  // Tiled HEIC: the first ispe is a 512x512 tile; the primary item (id 2) owns property #3.
  const heic = u8(box('ftyp', str('heic'), be32(0), str('mif1heic')),
    box('meta', be32(0),
      box('pitm', be32(0), be16(2)),
      box('iprp',
        box('ipco', box('hvcC', 1, 2, 3, 4), ispe(512, 512), ispe(4032, 3024)),
        box('ipma', be32(0), be32(2), be16(1), 2, 0x81, 0x02, be16(2), 1, 0x03))),
    box('mdat', 1, 2, 3));
  assert.deepEqual(RQIO.sniffImage(heic), { type: 'heic', mime: 'image/heic', width: 4032, height: 3024 });
  assert.deepEqual(RQIO.sniffImage(heic.subarray(0, 24)), { type: 'heic', mime: 'image/heic', width: null, height: null });
  assert.equal(RQIO.sniffImage(u8(box('ftyp', str('isom'), be32(0), str('isomavc1')))), null, 'mp4 is not an image');
});

test('sniffImage: TIFF', () => {
  const tiff = u8(str('II'), le16(42), le32(8), le16(2),
    le16(256), le16(4), le32(1), le32(3000), le16(257), le16(3), le32(1), le16(2000), le16(0), le32(0));
  assert.deepEqual(RQIO.sniffImage(tiff), { type: 'tiff', mime: 'image/tiff', width: 3000, height: 2000 });
});

test('sniffImage: garbage and truncated input give null or null sizes, never throw', () => {
  for (const bad of [undefined, null, 'x', 42, {}, [], new Uint8Array(0), u8(1, 2, 3), u8(str('BM')),
    u8(str('BMxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx')), u8(str('hello world, this is plain text')),
    new Uint8Array(4096), new Uint8Array(4096).fill(0xFF)]) {
    assert.equal(RQIO.sniffImage(bad), null);
  }
  assert.deepEqual(RQIO.sniffImage(u8(0xFF, 0xD8, 0xFF, 0xE0)), { type: 'jpeg', mime: 'image/jpeg', width: null, height: null });
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24;
  const sigs = [[0xFF, 0xD8, 0xFF], [0x89, ...str('PNG\r\n'), 0x1A, 0x0A], str('GIF89a'), str('BM'),
    [...str('RIFF'), 0, 0, 0, 0, ...str('WEBPVP8X')], [0, 0, 0, 24, ...str('ftypavif')], str('II*\0'), str('MM\0*')];
  for (let i = 0; i < 4000; i++) {
    const buf = Uint8Array.from({ length: 1 + (rnd() % 200) }, rnd);
    buf.set(sigs[i % sigs.length].slice(0, buf.length));
    const r = RQIO.sniffImage(buf);
    assert.ok(r === null || (typeof r.type === 'string' && (r.width === null) === (r.height === null)));
    const x = RQIO.parseExif(buf);
    assert.ok(x === null || typeof x === 'object');
  }
});

test('parseExif: fixture.jpg', () => {
  const x = RQIO.parseExif(sample);
  assert.deepEqual(x, {
    orientation: 1, make: 'Lorem', model: 'Ipsum Cam 1', software: x.software,
    dateTime: '2026:01:02 03:04:05', dateTimeOriginal: '2026:01:02 03:04:05', offsetTimeOriginal: '+01:00',
    exposureTime: 0.01, fNumber: 1.8, iso: 80, focalLength: 5.4, focalLength35: 23,
    pixelXDimension: 480, pixelYDimension: 300, hasGps: true
  });
  assert.ok(typeof x.software === 'string' && x.software.length > 0);
  assert.deepEqual(RQIO.parseExif(sample.subarray(0, 1 << 20)), x, 'same from the first 1 MB');
  assert.deepEqual(RQIO.parseExif(sample.buffer.slice(sample.byteOffset, sample.byteOffset + sample.byteLength)), x, 'ArrayBuffer input');
}, true);

test('parseExif: truncated copies of fixture.jpg never throw', () => {
  const app1Len = (sample[4] << 8) | sample[5];
  assert.ok(sample[2] === 0xFF && sample[3] === 0xE1 && app1Len > 100, 'sample starts with APP1');
  const cuts = [0, 1, 2, 3, 4, 5, 6, 11, 12, 13, 14, 17, 18, 19, 20, 21, 22, 30, 34, 46, 100, 200, 256, 300, 500, 746, 760, 1000];
  for (let c = 12; c < app1Len + 40; c += 97) cuts.push(c);
  for (let c = 0; c < 400; c++) cuts.push(c);
  let partial = 0;
  for (const c of cuts) {
    const r = RQIO.parseExif(sample.slice(0, c));
    assert.ok(r === null || typeof r === 'object', 'cut at ' + c);
    if (r && r.make === 'Lorem') partial++;
    RQIO.sniffImage(sample.slice(0, c));
  }
  assert.ok(partial > 0, 'some truncated copies still yield data');
  assert.equal(RQIO.parseExif(sample.slice(0, 16)), null);
}, true);

test('parseExif: hand-built big-endian EXIF in JPEG, PNG eXIf, WebP EXIF and bare TIFF', () => {
  const tiff = bigEndianTiff();
  const jpeg = u8(0xFF, 0xD8, 0xFF, 0xE0, be16(16), str('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0, exifApp1(tiff), 0xFF, 0xD9);
  assert.deepEqual(RQIO.parseExif(jpeg), BE_EXPECT);
  const png = u8(0x89, str('PNG\r\n'), 0x1A, 0x0A, be32(13), str('IHDR'), be32(1), be32(1), 8, 6, 0, 0, 0, be32(0),
    be32(tiff.length), str('eXIf'), Array.from(tiff), be32(0), be32(0), str('IEND'), be32(0));
  assert.deepEqual(RQIO.parseExif(png), BE_EXPECT);
  const webp = (payload) => u8(str('RIFF'), le32(0), str('WEBP'), str('VP8X'), le32(10), 8, 0, 0, 0, le24(0), le24(0),
    str('VP8 '), le32(3), 1, 2, 3, 0, str('EXIF'), le32(payload.length), payload);
  assert.deepEqual(RQIO.parseExif(webp(Array.from(tiff))), BE_EXPECT);
  assert.deepEqual(RQIO.parseExif(webp([...str('Exif\0\0'), ...tiff])), BE_EXPECT, 'WebP with Exif prefix');
  assert.deepEqual(RQIO.parseExif(tiff), BE_EXPECT);
  for (let c = 0; c <= jpeg.length; c++) RQIO.parseExif(jpeg.slice(0, c));     // every truncation
  for (let i = 20; i < jpeg.length - 2; i++) {                                 // every single-byte corruption
    const bad = jpeg.slice(); bad[i] ^= 0xFF;
    RQIO.parseExif(bad);
  }
  assert.equal(RQIO.parseExif(u8(0xFF, 0xD8, 0xFF, 0xD9)), null, 'JPEG without EXIF');
  assert.equal(RQIO.parseExif(null), null);
  assert.equal(RQIO.parseExif(u8(str('not an image at all'))), null);
});

test('buildExifSegment: structure (sorted tags, even offsets, only the allowed tags)', () => {
  const meta = {
    make: 'Lorem', model: 'Ipsum Cam 1', software: 'RectiQuadCrop 1.0', dateTime: '2026:10:19 09:07:20',
    dateTimeOriginal: '2026:10:19 09:07:20', offsetTimeOriginal: '+02:00', exposureTime: 1 / 120, fNumber: 1.8,
    iso: 80, focalLength: 5.4, focalLength35: 23, lensModel: 'Árvíztűrő lens', pixelXDimension: 1234,
    pixelYDimension: 987, hasGps: true, orientation: 6
  };
  const seg = RQIO.buildExifSegment(meta);
  assert.ok(seg instanceof Uint8Array);
  assert.deepEqual(Array.from(seg.subarray(0, 2)), [0xFF, 0xE1]);
  assert.equal((seg[2] << 8) | seg[3], seg.length - 2, 'segment length field');
  assert.deepEqual(Array.from(seg.subarray(4, 10)), str('Exif\0\0'));
  const tiff = seg.subarray(10);
  assert.deepEqual(Array.from(tiff.subarray(0, 8)), [0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  const dv = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const ifd0 = checkIfd(tiff, 8);
  assert.deepEqual([...ifd0.keys()], [0x010F, 0x0110, 0x0112, 0x0131, 0x0132, 0x8769]);
  const exifAt = dv.getUint32(ifd0.get(0x8769).pos, true);
  assert.equal(exifAt % 2, 0);
  const exif = checkIfd(tiff, exifAt);
  assert.deepEqual([...exif.keys()], [0x829A, 0x829D, 0x8827, 0x9000, 0x9003, 0x9011, 0x920A, 0xA002, 0xA003, 0xA405, 0xA434]);
  const rat = (t) => [dv.getUint32(exif.get(t).pos, true), dv.getUint32(exif.get(t).pos + 4, true)];
  assert.deepEqual(rat(0x829A), [1, 120]);
  assert.deepEqual(rat(0x829D), [18, 10]);
  assert.deepEqual(rat(0x920A), [54, 10]);
  assert.deepEqual(Array.from(tiff.subarray(exif.get(0x9000).pos, exif.get(0x9000).pos + 4)), str('0232'));
  assert.equal(ifd0.get(0x0132).count, 20);
  assert.equal(exif.get(0x9011).count, 7);
  assert.equal(dv.getUint16(ifd0.get(0x0112).pos, true), 1, 'orientation forced to 1');

  const back = RQIO.parseExif(u8(0xFF, 0xD8, Array.from(seg), 0xFF, 0xD9));
  const want = { ...meta, orientation: 1, hasGps: false };
  assert.deepEqual(back, want);
});

test('buildExifSegment: empty, partial and hostile metadata', () => {
  for (const meta of [undefined, null, {}, { make: '', model: 5, dateTime: 'yesterday', exposureTime: NaN, fNumber: -1,
    iso: Infinity, focalLength: 0, focalLength35: '23', offsetTimeOriginal: 'UTC', pixelXDimension: null }]) {
    const seg = RQIO.buildExifSegment(meta);
    assert.equal((seg[2] << 8) | seg[3], seg.length - 2);
    assert.deepEqual(RQIO.parseExif(u8(0xFF, 0xD8, Array.from(seg), 0xFF, 0xD9)), { orientation: 1, hasGps: false });
  }
  const long = RQIO.buildExifSegment({ make: 'x'.repeat(100000), model: 'é'.repeat(1000), iso: 1e9, exposureTime: 30, fNumber: 2.8, focalLength: 4.25 });
  assert.ok(long.length < 2000, 'strings are capped');
  const back = RQIO.parseExif(u8(0xFF, 0xD8, Array.from(long), 0xFF, 0xD9));
  assert.equal(back.make, 'x'.repeat(255));
  assert.ok(/^é+$/.test(back.model), 'UTF-8 cut on a character boundary');
  assert.deepEqual([back.iso, back.exposureTime, back.fNumber, back.focalLength], [65535, 30, 2.8, 4.25]);
  for (const v of [1 / 8000, 1 / 3, 0.3, 2.5, 1 / 1.3, 0.00234567, 123456.789, 1e-9]) {
    const seg = RQIO.buildExifSegment({ exposureTime: v });
    assert.ok(near(RQIO.parseExif(u8(0xFF, 0xD8, Array.from(seg), 0xFF, 0xD9)).exposureTime, v, 1e-6), 'rational ' + v);
  }
});

test('buildExifSegment + insertExif round trip on fixture.jpg', () => {
  const before = RQIO.parseExif(sample);
  const seg = RQIO.buildExifSegment({ ...before, software: 'RectiQuadCrop test', pixelXDimension: 3000, pixelYDimension: 2000 });
  const out = RQIO.insertExif(sample, seg);
  assert.ok(out instanceof Uint8Array && out !== sample);
  const after = RQIO.parseExif(out);
  for (const k of ['make', 'model', 'dateTime', 'dateTimeOriginal', 'offsetTimeOriginal', 'exposureTime', 'fNumber',
    'iso', 'focalLength', 'focalLength35', 'lensModel']) {
    assert.deepEqual(after[k], before[k], k);
  }
  assert.equal(after.orientation, 1);
  assert.equal(after.hasGps, false);
  assert.equal(after.software, 'RectiQuadCrop test');
  assert.deepEqual([after.pixelXDimension, after.pixelYDimension], [3000, 2000]);
  assert.deepEqual(RQIO.sniffImage(out), { type: 'jpeg', mime: 'image/jpeg', width: 480, height: 300 });

  // The old segment (GPS, thumbnail, maker notes) is gone and the image data is untouched.
  const oldLen = 2 + ((sample[4] << 8) | sample[5]);
  assert.equal(out.length, sample.length - oldLen + seg.length);
  assert.deepEqual(Buffer.from(out.subarray(2, 2 + seg.length)), Buffer.from(seg));
  assert.ok(Buffer.from(out.subarray(2 + seg.length)).equals(Buffer.from(sample.subarray(2 + oldLen))), 'rest is byte-identical');

  const twice = RQIO.insertExif(out, seg);
  assert.ok(Buffer.from(twice).equals(Buffer.from(out)), 'inserting twice is idempotent');
  const count = (b) => { let n = 0; for (let i = 0; i + 10 < b.length && i < 200000; i++) if (b[i] === 0xFF && b[i + 1] === 0xE1 && Buffer.from(b.subarray(i + 4, i + 10)).toString('latin1') === 'Exif\0\0') n++; return n; };
  assert.equal(count(twice), 1);

  const stripped = RQIO.insertExif(sample, null);
  assert.equal(stripped.length, sample.length - oldLen);
  assert.equal(RQIO.parseExif(stripped), null, 'null segment only strips');
}, true);

test('insertExif: placement after JFIF, non-JPEG input, malformed segment', () => {
  const seg = RQIO.buildExifSegment({ make: 'A' });
  const app0 = [0xFF, 0xE0, be16(16), str('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const dqt = [0xFF, 0xDB, be16(4), 1, 2];
  const tail = [0xFF, 0xDA, be16(2), 9, 9, 0xFF, 0xD9];
  const old = exifApp1(bigEndianTiff());
  const jpeg = u8(0xFF, 0xD8, app0, dqt, old, tail);
  assert.deepEqual(Array.from(RQIO.insertExif(jpeg, seg)), [0xFF, 0xD8, app0, Array.from(seg), dqt, tail].flat(Infinity));
  const noJfif = u8(0xFF, 0xD8, old, dqt, tail);
  assert.deepEqual(Array.from(RQIO.insertExif(noJfif, seg)), [0xFF, 0xD8, Array.from(seg), dqt, tail].flat(Infinity));

  const png = u8(0x89, str('PNG\r\n'), 0x1A, 0x0A);
  assert.equal(RQIO.insertExif(png, seg), png, 'non-JPEG returned unchanged');
  assert.equal(RQIO.insertExif(null, seg), null);
  assert.deepEqual(Array.from(RQIO.insertExif(jpeg, u8(1, 2, 3, 4, 5))), [0xFF, 0xD8, app0, dqt, tail].flat(Infinity), 'malformed segment is not spliced in');
  for (let c = 0; c <= jpeg.length; c++) RQIO.insertExif(jpeg.slice(0, c), seg);  // truncations never throw
});

// ---- PDF
const PDF_OPTS = {
  imgW: 480, imgH: 300, title: 'Árvíztűrő tükörfúrógép – próba', author: 'Test (Author) \\ one',
  creator: 'RectiQuadCrop', producer: 'RectiQuadCrop io.js', date: new Date(2026, 11, 24, 9, 5, 7)
};

function inspectPdf(pdf, jpeg, o) {
  const pageW = o.pageW || 595.28, pageH = o.pageH || 841.89, margin = o.margin === undefined ? 24 : o.margin;
  const s = Buffer.from(pdf).toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4\n%'), 'header');
  assert.ok(pdf[10] > 127 && pdf[11] > 127 && pdf[12] > 127 && pdf[13] > 127 && pdf[14] === 0x0A, 'binary comment line');

  const sx = /startxref\n(\d+)\n%%EOF\n$/.exec(s);
  assert.ok(sx, 'startxref / EOF');
  const xrefAt = Number(sx[1]);
  assert.equal(s.substr(xrefAt, 5), 'xref\n', 'startxref points at xref');
  const head = /^xref\n0 (\d+)\n/.exec(s.slice(xrefAt, xrefAt + 32));
  const size = Number(head[1]);
  assert.equal(size, 7);
  const table = xrefAt + head[0].length;
  const offsets = [];
  for (let n = 0; n < size; n++) {
    const line = s.substr(table + n * 20, 20);
    assert.ok(/^\d{10} \d{5} [nf] \n$/.test(line), '20-byte xref entry ' + n);
    if (n === 0) assert.equal(line, '0000000000 65535 f \n');
    else {
      assert.equal(line[17], 'n');
      offsets[n] = Number(line.slice(0, 10));
      assert.ok(s.startsWith(n + ' 0 obj\n', offsets[n]), 'xref offset of object ' + n);
    }
  }
  assert.ok(s.startsWith('trailer\n', table + size * 20));
  const trailer = s.slice(table + size * 20, s.indexOf('startxref', table));
  assert.ok(/\/Size 7\b/.test(trailer) && /\/Root 1 0 R/.test(trailer) && /\/Info 6 0 R/.test(trailer));
  const objText = (n) => s.slice(offsets[n], s.indexOf('endobj', offsets[n] + (n === 4 ? jpeg.length : 0)));

  // image XObject
  const img = s.slice(offsets[4], s.indexOf('stream\n', offsets[4]));
  const want = RQIO.sniffImage(jpeg);
  assert.ok(/\/Subtype \/Image/.test(img) && /\/Filter \/DCTDecode/.test(img) && /\/BitsPerComponent 8\b/.test(img));
  assert.equal(Number(/\/Width (\d+)/.exec(img)[1]), want.width);
  assert.equal(Number(/\/Height (\d+)/.exec(img)[1]), want.height);
  assert.equal(Number(/\/Length (\d+)/.exec(img)[1]), jpeg.length, 'image /Length');
  const dataAt = offsets[4] + img.length + 'stream\n'.length;
  assert.ok(Buffer.from(pdf.subarray(dataAt, dataAt + jpeg.length)).equals(Buffer.from(jpeg)), 'JPEG embedded as-is');
  assert.ok(s.startsWith('\nendstream\nendobj\n', dataAt + jpeg.length));

  // page + content stream
  const page = objText(3);
  const mb = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(page);
  assert.ok(near(Number(mb[1]), pageW, 1e-5) && near(Number(mb[2]), pageH, 1e-5), 'MediaBox');
  assert.ok(/\/XObject << \/Im0 4 0 R >>/.test(page) && /\/Contents 5 0 R/.test(page) && /\/Parent 2 0 R/.test(page));
  assert.ok(/\/Kids \[3 0 R\] \/Count 1/.test(objText(2)) && /\/Type \/Catalog \/Pages 2 0 R/.test(objText(1)));
  const cs = /<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/.exec(objText(5));
  assert.equal(Number(cs[1]), cs[2].length, 'content /Length');
  const cm = /^q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm \/Im0 Do Q$/.exec(cs[2]);
  assert.ok(cm, 'content stream: ' + cs[2]);
  const [w, h, x, y] = cm.slice(1).map(Number);
  const eps = 0.002;
  assert.ok(x >= margin - eps && x + w <= pageW - margin + eps, 'inside horizontal margins');
  assert.ok(y >= margin - eps && y + h <= pageH - margin + eps, 'inside vertical margins');
  assert.ok(Math.abs(y + h - (pageH - margin)) < eps, 'aligned to the top margin');
  assert.ok(Math.abs(x - (pageW - w) / 2) < eps, 'centred horizontally');
  assert.ok(Math.abs(w / h - o.imgW / o.imgH) < 1e-3 * (o.imgW / o.imgH), 'aspect ratio');
  assert.ok(Math.abs(w - (pageW - 2 * margin)) < eps || Math.abs(h - (pageH - 2 * margin)) < eps, 'fills one dimension');
  return { s, img, info: objText(6), rect: [x, y, w, h] };
}

test('buildPdf: fixture.jpg on A4, self-check of xref, stream and placement', () => {
  const pdf = RQIO.buildPdf({ jpeg: sample, ...PDF_OPTS });
  assert.ok(pdf instanceof Uint8Array);
  const r = inspectPdf(pdf, sample, PDF_OPTS);
  assert.ok(/\/ColorSpace \/DeviceRGB/.test(r.img));
  assert.ok(Math.abs(r.rect[2] - 547.28) < 0.01, 'landscape photo spans the page width');
  // Info dictionary
  const hex = '<FEFF' + Array.from(PDF_OPTS.title, (c) => c.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()).join('') + '>';
  assert.ok(r.info.includes('/Title ' + hex), 'non-ASCII title as UTF-16BE hex');
  assert.ok(r.info.includes('/Author (Test \\(Author\\) \\\\ one)'), 'escaped literal string');
  assert.ok(r.info.includes('/Creator (RectiQuadCrop)') && r.info.includes('/Producer (RectiQuadCrop io.js)'));
  assert.ok(/\/CreationDate \(D:20261224090507(Z|[+-]\d\d'\d\d')\)/.test(r.info), 'CreationDate');
  assert.equal(RQIO.buildPdf({ jpeg: u8(1, 2, 3) }), null, 'non-JPEG payload');
  assert.equal(RQIO.buildPdf(), null);
}, true);

test('buildPdf: other page sizes, tall images, grayscale JPEG, defaults', () => {
  // Header-only JPEGs are enough here: buildPdf embeds the bytes without decoding them.
  const fake = (w, h, comps) => u8(0xFF, 0xD8, 0xFF, 0xE0, be16(16), str('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0,
    0xFF, 0xC0, be16(8 + comps * 3), 8, be16(h), be16(w), comps, Array(comps * 3).fill(1), 0xFF, 0xD9);
  const tall = fake(1000, 3000, 3);
  let o = { imgW: 1000, imgH: 3000 };
  let r = inspectPdf(RQIO.buildPdf({ jpeg: tall, ...o }), tall, o);
  assert.ok(Math.abs(r.rect[3] - 793.89) < 0.01, 'tall image spans the page height');
  assert.ok(/\/CreationDate \(D:\d{14}/.test(r.info) && !/\/Title/.test(r.info), 'defaults: only CreationDate');

  o = { imgW: 1000, imgH: 3000, pageW: 841.89, pageH: 595.28, margin: 0 };
  inspectPdf(RQIO.buildPdf({ jpeg: tall, ...o }), tall, o);
  o = { imgW: 50, imgH: 40, pageW: 612, pageH: 792, margin: 36 };
  const small = fake(50, 40, 3);
  inspectPdf(RQIO.buildPdf({ jpeg: small, ...o }), small, o);

  const gray = fake(640, 480, 1);
  o = { imgW: 640, imgH: 480 };
  r = inspectPdf(RQIO.buildPdf({ jpeg: gray, ...o }), gray, o);
  assert.ok(/\/ColorSpace \/DeviceGray/.test(r.img), '1-component JPEG -> DeviceGray');

  // imgW / imgH omitted: taken from the JPEG frame header.
  r = inspectPdf(RQIO.buildPdf({ jpeg: gray }), gray, o);
});

test('buildPdf: external validators (optional)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rqio-'));
  const file = path.join(dir, 'out.pdf');
  try {
    fs.writeFileSync(file, RQIO.buildPdf({ jpeg: sample, ...PDF_OPTS }));
    const run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 60000, windowsHide: true });

    if (run('python', ['-c', 'import pypdf']).status === 0) {
      const py = [
        'import sys, json, pypdf',
        'r = pypdf.PdfReader(sys.argv[1], strict=True)',
        'p = r.pages[0]',
        'im = p["/Resources"]["/XObject"]["/Im0"]',
        'print(json.dumps(dict(pages=len(r.pages), box=[float(v) for v in p.mediabox], filter=str(im["/Filter"]),',
        '  w=int(im["/Width"]), h=int(im["/Height"]), cs=str(im["/ColorSpace"]), n=len(im._data),',
        '  title=r.metadata.title, author=r.metadata.author, creator=r.metadata.creator, producer=r.metadata.producer,',
        '  date=str(r.metadata.creation_date)), ensure_ascii=True))'
      ].join('\n');
      const res = run('python', ['-c', py, file]);
      assert.equal(res.status, 0, 'pypdf (strict) rejected the file:\n' + res.stderr);
      const j = JSON.parse(res.stdout);
      assert.deepEqual({ ...j, date: j.date.slice(0, 19) }, {
        pages: 1, box: [0, 0, 595.28, 841.89], filter: '/DCTDecode', w: 480, h: 300, cs: '/DeviceRGB',
        n: sample.length, title: PDF_OPTS.title, author: PDF_OPTS.author, creator: PDF_OPTS.creator,
        producer: PDF_OPTS.producer, date: '2026-12-24 09:05:07'
      });
      notes.push('pypdf (strict mode): OK - 1 page, image 480x300 /DCTDecode, metadata round-trips');
    } else notes.push('pypdf: not available (skipped)');

    const pi = run('pdfinfo', [file]);
    if (!pi.error && pi.status !== null) {
      assert.equal(pi.status, 0, 'pdfinfo failed:\n' + pi.stderr);
      assert.ok(/^Pages:\s+1$/m.test(pi.stdout) && /^Page size:\s+595\.28 x 841\.89 pts \(A4\)/m.test(pi.stdout), pi.stdout);
      assert.ok(!/error/i.test(pi.stderr), 'pdfinfo reported errors:\n' + pi.stderr);
      notes.push('pdfinfo: OK - ' + /^Page size:.*$/m.exec(pi.stdout)[0].replace(/\s+/g, ' ') + ', PDF version ' + (/^PDF version:\s+(\S+)/m.exec(pi.stdout) || [])[1]);
    } else notes.push('pdfinfo: not available (skipped)');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, true);

test('formatBytes / formatExifDate', () => {
  const cases = [[0, '0 B'], [1, '1 B'], [1023, '1023 B'], [1024, '1.00 kB'], [1536, '1.50 kB'], [10240, '10.0 kB'],
    [102400, '100 kB'], [1048575, '1.00 MB'], [1048576, '1.00 MB'], [3232750, '3.08 MB'], [52428800, '50.0 MB'],
    [1073741824, '1.00 GB'], [5 * 1073741824, '5.00 GB'], [2048 * 1073741824, '2048 GB'], ['2048', '2.00 kB']];
  for (const [n, want] of cases) assert.equal(RQIO.formatBytes(n), want, String(n));
  for (const bad of [NaN, -1, Infinity, undefined, 'abc']) assert.equal(RQIO.formatBytes(bad), '', String(bad));

  assert.equal(RQIO.formatExifDate('2026:10:19 09:07:20'), '2026-10-19 09:07:20');
  for (const same of ['2026-10-19 09:07:20', '2026:10:19', '', 'garbage', '2026:10:19 09:07:20 ', null, undefined, 7]) {
    assert.equal(RQIO.formatExifDate(same), same);
  }
});

// ------------------------------------------------------------------ summary
for (const n of notes) console.log('NOTE  ' + n);
console.log('\n' + (failed ? 'FAIL' : 'PASS') + ': ' + passed + ' passed, ' + failed + ' failed' + (skipped ? ', ' + skipped + ' skipped' : ''));
if (failed) process.exit(1);
