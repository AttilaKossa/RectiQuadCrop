// Assembles the single standalone index.html from the parts in src/.
// Usage: node build.mjs
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const src = (name) => readFileSync(join(root, 'src', name), 'utf8');

const LICENSE_HEADER = `
  RectiQuadCrop - manual perspective and curvature correction in a single HTML file.
  Copyright (c) 2026 Attila KOSSA. All rights reserved.

  You may use this file for any purpose and share unmodified copies of it.
  Modified versions may not be distributed. Provided "as is", without warranty
  of any kind. See the LICENSE file for the full terms.

  This file is generated from the parts in src/ by build.mjs.
`;

const appParts = readdirSync(join(root, 'src')).filter((f) => /^app-\d+.*\.js$/.test(f)).sort();
const app = "(function () {\n'use strict';\n" + appParts.map((f) => src(f)).join('\n') + '\n})();';
const parts = { license: LICENSE_HEADER, styles: src('styles.css'), core: src('core.js'), io: src('io.js'), app };

for (const k of ['core', 'io', 'app']) {
  if (/<\/script/i.test(parts[k])) throw new Error(`"${k}" contains a closing script tag sequence – it would break the inlined HTML`);
}
if (/<\/style/i.test(parts.styles)) throw new Error('styles contain a closing style tag sequence');
if (parts.license.includes('--')) throw new Error('license header must not contain "--" (HTML comment)');

// {{img:name.webp}} in the template -> the picture from src/help/ as a data URI
const TYPES = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' };
let html = src('template.html').replace(/\{\{img:([\w-]+\.(webp|jpg|png))\}\}/g, (m, name, ext) =>
  `data:${TYPES[ext]};base64,${readFileSync(join(root, 'src', 'help', name)).toString('base64')}`);
for (const [k, v] of Object.entries(parts)) {
  const tag = k === 'license' ? '<!--{{license}}-->' : `/*{{${k}}}*/`;
  if (!html.includes(tag)) throw new Error(`placeholder for "${k}" not found in template.html`);
  html = html.replace(tag, () => (k === 'license' ? `<!--${v}-->` : v));
}
writeFileSync(join(root, 'index.html'), html);
console.log(`index.html written: ${(Buffer.byteLength(html) / 1024).toFixed(1)} kB (${appParts.length} app parts)`);
