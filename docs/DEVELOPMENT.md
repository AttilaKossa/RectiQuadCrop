# Developer notes

These notes explain how RectiQuadCrop is built and how its parts work together. For using the program, see the [README](../README.md) and the built-in Help.

Please note the [licence](../LICENSE): you may study and change the source code for your own use, but modified versions may not be distributed without permission.

[Building](#building) · [Files](#files) · [Architecture](#architecture) · [The mathematics](#the-mathematics) · [Rendering](#rendering) · [Export](#export) · [File-format helpers](#file-format-helpers) · [Limits](#limits) · [Testing](#testing) · [Common tasks](#common-tasks) · [Design decisions](#design-decisions)

## Building

Node.js is needed only for building and testing. There is no `package.json` and nothing to install.

```
node build.mjs
node tests/core.test.mjs
node tests/io.test.mjs
```

> **Never edit `index.html` directly.** It is generated. Edit the parts in `src/` and run `node build.mjs`; the next build overwrites manual changes.

The app runs from `file://`. Only the scripting hook `openUrl()` needs a local web server, because `fetch()` does not work from `file://`.

## Files

| Path | Purpose |
|---|---|
| `index.html` | **Generated** app, the only file users need |
| `build.mjs` | Assembles `index.html`; also contains the licence header |
| `src/template.html` | Markup, SVG icon sprite, all dialogs, Help and About texts |
| `src/styles.css` | Styles, dark and light theme through CSS variables |
| `src/core.js` | Pure mathematics and the CPU renderer, `globalThis.RQCore`. No DOM |
| `src/io.js` | Image sniffing, EXIF, PDF, `globalThis.RQIO`. No DOM |
| `src/app-00-base.js` | `APP` configuration, `LIMITS`, state `S`, preferences, undo/redo, geometry, message dialog |
| `src/app-10-viewer.js` | Pan/zoom class `View`, source viewer, markers, magnifier, pointer input |
| `src/app-20-preview.js` | Live preview: WebGL2 shader and CPU fallback |
| `src/app-30-ui.js` | Opening images, rotation, sidebar panels, dialogs, keyboard |
| `src/app-40-export.js` | Worker rendering, encoding, comparison sheet, folder picker, saving |
| `src/app-90-main.js` | Refresh loop, start-up, scripting hook |
| `src/help/*.webp` | The four Help pictures, embedded by the build |
| `docs/images/` | Pictures for the README, the logo and the social preview |
| `examples/` | Computer-generated sample photos and their exact points |
| `tests/*.test.mjs` | Test suites without a framework |
| `tests/fixture.jpg` | Small computer-generated photo with invented EXIF data, for the tests |

### How the build works

`build.mjs` reads `src/template.html` and

1. replaces `{{img:name.webp}}` with the picture from `src/help/` as a data URI,
2. inserts the licence header, `styles.css`, `core.js`, `io.js` and the app code at the placeholders `<!--{{license}}-->`, `/*{{styles}}*/`, `/*{{core}}*/`, `/*{{io}}*/`, `/*{{app}}*/`,
3. joins all `src/app-<number>*.js` files in alphabetical order inside **one** strict-mode function.

Consequences: the `app-*.js` files share one scope and use no `import`/`export`; the number in the file name defines the order. The build stops if a script contains a closing script tag sequence, if the CSS contains a closing style tag, or if the licence header contains `--`.

`core.js` stays in its own `<script id="rq-core">` element because the export worker is created from that element's text.

## Architecture

### Data flow

```
user input ──> change state S ──> changed()
                                    ├─ recompute()    mapping, aspect, width, margins
                                    ├─ syncUI()       panels, buttons, status line
                                    └─ requestDraw()  one animation frame: drawSrc() + drawOut()
```

**Rule:** after any change of points or settings call `changed()`. For a view-only change (pan, zoom, theme) `requestDraw()` is enough. Call `pushUndo()` *before* changing points.

### State `S` (in `app-00-base.js`)

| Group | Fields |
|---|---|
| Image | `src` (working canvas), `srcW`, `srcH`, `origW`, `origH`, `reduced`, `rotation` (clockwise quarter turns), `srcVersion`, `exif`, `fileName`, `fileSize`, `fileType` |
| Points | `corners` (0–4 points `[x, y]`), `mids` (four points or `null`), `midsOn`, `selected`, `hover` (0–3 corners, 4–7 midpoints), `undo`, `redo` |
| Correction | `aspect`, `aspectSrc` (`auto`, `manual`, `estimate`, `preset`), `outside` (`crop`, `show`), `margin` (percent), `interp` |
| Export | `outW`, `outWAuto`, `format`, `quality`, `keepExif`, `saveRect`, `saveCmp`, `saveCmpPdf`, `baseName` |
| Interface | `theme`, `layout`, `split`, `welcome`, `busy` |
| Derived | `mapping`, `quad`, `margins` (fractions per side) |

Points are stored in pixels of the **working canvas**, after EXIF orientation, user rotation and any size reduction. The interface rounds to 0.1 px. Undo covers points only, not settings.

### Preferences

The fields in `PREF_FIELDS` are stored as JSON in `localStorage` under `rectiquadcrop.prefs.v1`. On loading, a value is accepted only if its type matches the default. Unknown keys are ignored, so old stored settings do no harm. Without stored preferences the light theme is used if the system prefers it.

### Views

`View` maps content to screen coordinates: `screen = content * scale + t`, in CSS pixels. There are two instances, `srcView` and `outView`. `auto` keeps a view fitted until the user zooms or pans. The preview's content unit is one export pixel, so 100 % means actual export size.

### Dialogs

All dialogs are native `<dialog>` elements. `askDialog(title, html, buttons)` returns a promise with the id of the pressed button, or `null` on Esc. It uses `innerHTML`, so pass file and folder names through `escapeHtml()`.

### Scripting hook

`window.RectiQuadCrop` exists for automated tests:

| Member | Purpose |
|---|---|
| `version`, `state` | Version string and the live state object `S` |
| `openUrl(url)`, `openFile(file)` | Load an image |
| `setCorners([[x,y],…])` | Set corners and switch midpoints off |
| `setMids(on, points?)` | Switch midpoints on or off, optionally with positions |
| `set(key, value)` | Set one state field and refresh |
| `produceFiles()` | Render all ticked outputs, returns `[{ name, blob }]` without saving |
| `refresh()` | Same as `changed()` |

## The mathematics

### Conventions

- Image coordinates are continuous pixels, x right, y down. Pixel (i, j) covers `[i, i+1) × [j, j+1)`.
- The target rectangle has coordinates (u, v) in `[0, 1]²`, u right, v down.
- Corners `[TL, TR, BR, BL]` lie at uv (0,0), (1,0), (1,1), (0,1).
- Midpoints `[top, right, bottom, left]` lie at uv (½,0), (1,½), (½,1), (0,½).
- The mapping goes **from the target to the source**, as inverse warping requires.

### Mapping

```
p(u, v) = h(u, v) + Σj Nj(ξ, η) · Dj          ξ = 2u − 1,  η = 2v − 1

N_top    = ½ (1 − ξ²)(1 − η)        N_right = ½ (1 + ξ)(1 − η²)
N_bottom = ½ (1 − ξ²)(1 + η)        N_left  = ½ (1 − ξ)(1 − η²)

Dj = midpoint j − h(uv of midpoint j)
```

- `h` is the homography through the four corners (Heckbert's closed form, `H[8] = 1`).
- ξ and η are clamped to `[−1, 1]` in the correction term only. Outside the rectangle the curvature correction therefore stays constant while the perspective continues.
- Points with a homogeneous coordinate `w ≤ 1e-9` lie beyond the horizon and are invalid.

Properties, all covered by tests: the mapping passes exactly through all eight points; untouched midpoints give exactly the 4-point transform; without midpoints it is the pure homography.

### Where midpoints belong

The default position is the **projective** middle of an edge, not the halfway point between its corners. Under perspective it lies nearer to the more distant corner. Users should move a midpoint mainly at right angles to its edge. Sliding it along the edge distorts the result: in a synthetic test with a far/near side ratio of 0.90, placing the midpoints halfway caused errors of up to 37 px in a 2000 × 1400 px output. The Help explains this.

### Other functions in `RQCore`

| Function | Result |
|---|---|
| `solveHomography(corners)` | 3 × 3 matrix, row-major, or `null` if degenerate |
| `baseMidpoints(corners)` | Projective edge middles |
| `makeMapping({ corners, mids })` | `{ H, D, useMids, map(u, v, out) }` or `null` |
| `sampleEdge(mapping, edge, n)` | Points along an edge, for the drawn curve |
| `defaultAspect`, `defaultWidth` | The Auto values |
| `estimateAspect(corners, w, h)` | True proportions by the method of Zhang and He ("Whiteboard scanning and image enhancement"). Assumes square pixels and the principal point at the image centre, so it is unreliable for cropped or nearly frontal photos |
| `quadInfo(corners)` | Convexity, orientation, self-intersection, area |
| `rotatePoints(points, w, h, dir)` | Coordinates after a quarter turn |
| `fitMargins(mapping, w, h, m)` | Largest margin per side, at most `m`, that stays inside the photo |
| `render(job)` | CPU warp, see below |

`fitMargins` lets all four sides grow together in 60 steps. A side stops, after bisection, where its outer line would leave the photo. This is why Show outside never needs a fill colour.

## Rendering

**The mapping formula exists three times. Change all three together:**

1. `mapPoint()` in `src/core.js`
2. inlined in `render()` in `src/core.js`, for speed
3. `mapUV()` in the fragment shader in `src/app-20-preview.js`

A test compares 1 and 2. The shader is not covered by the automated tests; check it visually, for example against the CPU preview.

**Live preview.** WebGL2 warps every screen pixel in the fragment shader, with mipmaps and anisotropic filtering. The texture is limited to 8192 px per side. If WebGL2 is missing or fails, a CPU preview takes over (source reduced to 1100 px, output to 900 px). Append `?nogl` to the address to force it.

**`RQCore.render(job)`** renders rows `rowStart` to `rowEnd` as RGBA:

| Field | Meaning |
|---|---|
| `src` | `{ data, width, height }` |
| `corners`, `mids` | Points; `mids` may be `null` |
| `outW`, `outH` | Full output size |
| `u0`, `v0`, `u1`, `v1` | Rendered window; exceeds 0–1 with a margin |
| `interp` | `bicubic` (Catmull-Rom) or `bilinear` |
| `ss` | Supersampling per axis, 1–4 |
| `edge` | `clamp` repeats the border pixel instead of using `bg` |
| `bg` | Background RGBA |
| `srcScaleX`, `srcScaleY` | Scale if `src` is a reduced copy |

## Export

`runExport()` in `src/app-40-export.js`:

1. Checks the size limits, and warns about large outputs and twisted quadrilaterals.
2. `chooseTarget()` opens the folder picker (`showDirectoryPicker`). If a file already exists it asks *Cancel / Overwrite / Keep both*; "Keep both" uses one common number for all files, such as `name_rectified (2).jpg`.
3. `produceFiles()` renders and encodes.
4. `writeToDir()` writes the files. A newly created file is removed again if writing fails.

**Browsers without a folder picker** (Firefox, Safari): a one-time notice per session, then ordinary downloads.

**Rendering.** A Web Worker is created from a Blob containing the text of `#rq-core` plus a small message handler. It returns strips of rows, which drive the progress bar. If the worker cannot start, the same work runs in strips on the main thread. Cancel terminates the worker.

**Downscaling quality.** Supersampling follows the ratio of source to output pixels. Above 4 : 1 the source is reduced first, so 4 × 4 samples are always enough.

**Encoding.** JPG and PNG use `canvas.toBlob`. Sources that may contain transparency are flattened onto white for JPG. With EXIF enabled, a newly built segment is inserted into the JPG.

**Comparison sheet.** `buildComparison()` draws a 2000 px wide canvas. The PDF contains it as a JPEG on one A4 page.

**Browser rules to remember**

- The picker needs a recent user action. Do not put long asynchronous work before `chooseTarget()`.
- Chrome and Edge are expected to refuse special folders such as Desktop, Documents and Downloads themselves; a subfolder works. The Help mentions this.

## File-format helpers

`RQIO` in `src/io.js`. Parsers check all bounds and return `null` for bad input instead of throwing.

| Function | Purpose |
|---|---|
| `sniffImage(bytes)` | Type and, if possible, size from the header, so that very large images can be refused *before* decoding |
| `parseExif(bytes)` | Orientation, make, model, dates, exposure, aperture, ISO, focal length, lens, `hasGps` |
| `buildExifSegment(meta)` | New APP1 segment with basic fields. Never contains GPS or thumbnails |
| `insertExif(jpeg, segment)` | Inserts the segment into a JPG |
| `buildPdf(opts)` | One-page PDF with an embedded JPEG |
| `formatBytes`, `formatExifDate` | Display helpers |

Only the first 1 MiB of a file is read for sniffing and EXIF.

## Limits

Values from `LIMITS` in `src/app-00-base.js`:

| Limit | Value |
|---|---|
| Question before loading | above 40 MP or 80 MB |
| Always reduced | above 100 MP or 11 000 px per side |
| Reduced working copy | about 24 MP |
| Warning before export | above 50 MP |
| Maximum output | 100 MP and 16 384 px per side |

The README and the Help list what the program is not made for.

## Testing

| Suite | Tests | Covers |
|---|---|---|
| `tests/core.test.mjs` | 23 | Homography, mapping, midpoints, aspect ratio, rotation, margins, renderer; also prints timings |
| `tests/io.test.mjs` | 18 | Header sniffing, EXIF reading and writing, PDF, formatting |

The PDF test also uses `pypdf` and `pdfinfo` as independent checkers if they are installed. The interface has no automated tests. After a change, check by hand:

1. Open a sample photo, mark four corners, switch the midpoints on, move one, undo and redo.
2. Compare Crop and Show outside with a margin of 25 %.
3. Export JPG, PNG, comparison sheet and PDF into a folder; repeat and try "Keep both".
4. Repeat step 1 with `?nogl` at the end of the address.
5. Look at both themes and at a low window (about 1280 × 600).
6. Make sure the browser console shows no errors.

The interface has been tested in Chrome on Windows 11. Firefox and Safari have not been tested.

## Common tasks

**Release a new version.** Change `APP.version` in `src/app-00-base.js`, add an entry to `CHANGELOG.md`, build, run both test suites and do the manual check. Commit, then publish a GitHub release and attach `index.html`, renamed to `RectiQuadCrop.html`. `RQCore.VERSION` is separate and not shown to users.

**Change the Buy Me a Coffee address.** Edit `donateUrl` in `src/app-00-base.js` and build. The README has a prepared button at its end.

**Add a stored setting.** Add the default to `S` and the name to `PREF_FIELDS`, update `syncPanels()`, and call `savePrefs()` and `changed()` in the event handler. Consider `resetAll()`.

**Edit the Help.** The text is in `src/template.html`. Update it whenever the behaviour changes. The pictures are in `src/help/` and are embedded by the build.

## Design decisions

**No automatic corner detection.** The program is for cases where a person wants full control.

**No fill colours.** Show outside uses only real image content. A margin stops where the photo ends.

**One correction method.** During development the program also offered the plain 8-node serendipity element (Q8), which uses a bilinear base instead of the homography. Both pass through all eight points, but on a flat surface with correctly placed midpoints only the present method is exact. For a 2000 × 1400 px output, Q8 deviated by:

| Far side / near side | Largest Q8 deviation |
|---|---|
| 0.95 | 0.2 px |
| 0.90 | 0.8 px |
| 0.80 | 3.6 px |
| 0.70 | 9.6 px |
| 0.50 | 40 px |

The Q8 method was therefore removed.
