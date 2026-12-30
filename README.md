<p align="center">
  <img src="docs/images/banner.png" alt="RectiQuadCrop: any skewed rectangle in a photo, straightened by hand" width="100%">
</p>

<p align="center">
  <a href="https://attilakossa.github.io/RectiQuadCrop/"><img src="https://img.shields.io/badge/try%20it-online-46c4a2" alt="Try it online"></a>
  <a href="../../releases/latest"><img src="https://img.shields.io/badge/download-latest%20release-2a6db0" alt="Download the latest release"></a>
  <img src="https://img.shields.io/badge/runs-100%25%20offline-ff9f45" alt="Runs offline">
  <img src="https://img.shields.io/badge/dependencies-none-2e9e5b" alt="No dependencies">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-free%20to%20use-23282e" alt="Licence: free to use"></a>
</p>

**RectiQuadCrop turns a skewed rectangle in a photo into a true rectangle.** Mark the four corners of a blackboard, a whiteboard, a picture or a screen, and get it back straight, as if you had stood right in front of it. If the camera has bent the edges, four more points straighten those too.

The whole program is **one HTML file**. Open it in your browser and start. There is nothing to install, and your photos never leave your computer.

<p align="center">
  <img src="docs/images/demo.gif" width="100%" alt="Animation: a photo of a chalkboard is opened, its four corners are marked, the bent edges are corrected and the straight board is exported">
</p>

> 🎨 **About the pictures:** all photos on this page are computer-generated. They were made to demonstrate how RectiQuadCrop works and contain only "lorem ipsum" content. The marked points, corrected images and screenshots are real results of running the program on them.

## 📖 Contents

[Features](#-features) · [Quick start](#-quick-start) · [Examples](#%EF%B8%8F-examples) · [How to use it](#-how-to-use-it) · [Bent edges](#-bent-edges-4-or-8-points) · [Settings](#%EF%B8%8F-settings) · [Export](#-export) · [How it works](#-how-it-works) · [Accuracy](#-accuracy) · [Limitations](#-limitations) · [Troubleshooting](#%EF%B8%8F-troubleshooting) · [Privacy](#-privacy) · [For developers](#-for-developers) · [Licence](#-licence)

## ✨ Features

| | | |
|:-:|---|---|
| 🎯 | **You decide** | You place the corners yourself, with a magnifier. No automatic detection that guesses wrong. |
| 🌊 | **Straightens bent edges** | Four optional edge midpoints correct the gentle curvature that phone lenses cause. |
| ⚡ | **Live preview** | The corrected picture follows every move of a point. |
| 📐 | **Correct proportions** | Automatic, estimated from the perspective, a preset such as 16 : 9 or A4, or your own value. |
| 🖼️ | **Crop or keep the surroundings** | Save only the rectangle, or also a margin of the real photo around it. |
| 📄 | **Comparison sheet** | Original, corrected image, points and settings on one page, as an image or PDF. |
| 🔒 | **Private and offline** | No upload, no account, no tracking, no third-party code. |

It also has undo and redo, 90° rotation, editable coordinates, keyboard fine-tuning down to 0.1 pixel, a dark and a light theme, and a detailed built-in Help.

## 🚀 Quick start

**🌐 In the browser:** open **[attilakossa.github.io/RectiQuadCrop](https://attilakossa.github.io/RectiQuadCrop/)**. Your photos stay on your computer here too.

**💾 As a file:** download `RectiQuadCrop.html` from the [latest release](../../releases/latest) and double-click it. It works without an internet connection.

Then:

1. 📂 **Open a photo.** Use the button, drag it into the window, or paste it with <kbd>Ctrl</kbd>+<kbd>V</kbd>.
2. 🎯 **Mark the corners.** Hold <kbd>Ctrl</kbd> and click: top-left, top-right, bottom-right, bottom-left.
3. ✅ **Press Export** and choose a folder.

No photo at hand? Take one from the [`examples`](examples) folder. The exact coordinates of its corners are listed there.

## 🖼️ Examples

Left: the photo with the marked points. Right: the exported file.

| |
|:---:|
| ![A chalkboard, photographed from the left, and the straightened board](docs/images/example_1_chalkboard.jpg)<br>🧑‍🏫 A chalkboard, photographed from the side with a lens that bends the edges |
| ![A whiteboard with sketches and sticky notes, before and after](docs/images/example_2_whiteboard.jpg)<br>📝 A whiteboard after a meeting |
| ![A framed picture on a brick wall, before and after](docs/images/example_3_framed_picture.jpg)<br>🏞️ A framed picture, cropped to the picture itself |
| ![A slide on a projection screen, before and after](docs/images/example_4_projection_screen.jpg)<br>📽️ A slide on a projection screen, seen from a side seat |

## 🧭 How to use it

<p align="center"><img src="docs/images/screenshot.jpg" width="100%" alt="The program window: the original on the left, the result in the middle, the settings on the right"></p>

The **original** is on the left, the **result preview** next to it, and all **settings** are on the right. The layout button at the top puts the two pictures on top of each other instead, and the button next to it switches between the dark and the light theme:

<p align="center"><img src="docs/images/screenshot_light.jpg" width="100%" alt="The same window with the light theme and stacked pictures, showing a whiteboard"></p>

### 🎯 Place the points precisely

While you hold <kbd>Ctrl</kbd>, a magnifier shows the exact pixel under the pointer.

<p align="center"><img src="docs/images/magnifier.jpg" width="560" alt="The magnifier shows the corner of the board strongly enlarged"></p>

### ⌨️ Mouse and keyboard

| Action | How |
|---|---|
| Place the next corner | <kbd>Ctrl</kbd> + click (<kbd>⌘</kbd> + click on a Mac) |
| Move a point | <kbd>Shift</kbd> + drag |
| Fine-tune the selected point | Arrow keys: 1 px · with <kbd>Shift</kbd>: 10 px · with <kbd>Alt</kbd>: 0.1 px |
| Zoom / move the picture | Mouse wheel / drag |
| Fit to the window / 100 % | <kbd>F</kbd> / <kbd>1</kbd> |
| Undo / redo | <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> |
| Open a photo / Help | <kbd>Ctrl</kbd>+<kbd>O</kbd> / <kbd>F1</kbd> |

You can also type the coordinates into the table, or step them with the small arrows.

💡 **Several photos from the same position?** Tick **Keep points for the next image**. The points stay in place if the next photo has the same size.

## 🌊 Bent edges: 4 or 8 points

Four corners describe the perspective. But many lenses also bend straight lines, so the edge of a board looks like a shallow arc. Four points cannot fix that. Eight points can:

<p align="center"><img src="docs/images/four_or_eight_points.gif" width="860" alt="Animation: with 4 points the frame of the corrected board is still bent, with 8 points it is straight"><br><sub>The dashed line is a true rectangle. Computer-generated sample picture with rather strong lens distortion.</sub></p>

1. Place the four corners first.
2. Tick **Edge midpoints (curved edges)**. A cyan diamond appears on each side.
3. Zoom in, hold <kbd>Shift</kbd> and drag each diamond onto the real edge.

<p align="center"><img src="docs/images/midpoint.jpg" width="100%" alt="Left: the line leaves the bent edge. Right: the midpoint has been dragged onto the edge and the line follows it"></p>

> ⚠️ **Drag at right angles to the edge, not along it.** A midpoint often does not start halfway between the two corners, but nearer to the more distant one. That is correct: it is the middle in perspective. Sliding it along the edge would stretch one half of the picture and squeeze the other.

If an edge is straight, leave its midpoint alone. Untouched midpoints change nothing. **Straighten** puts all of them back.

## ⚙️ Settings

<img src="docs/images/sidebar.png" width="330" align="right" alt="The settings panel">

### 📐 Aspect ratio

A photo does not always reveal the true shape of an object, so the ratio of width to height can be set:

- **Auto** is the default, calculated from the two diagonals.
- **Estimate** calculates the real proportions from the perspective.
- **Preset** offers common ratios such as 4 : 3, 16 : 9 and A4.
- Or **type** the ratio, if you know it.

| Sample picture | True | Auto | Estimate |
|---|---|---|---|
| Chalkboard | 2.00 | 1.90 | 2.02 |
| Whiteboard | 1.50 | 1.35 | 1.50 |
| Framed picture | 0.75 | 0.74 | 0.75 |
| Projection screen | 1.78 | 1.78 | 1.79 |

**Estimate** needs an uncropped photo taken at a clear angle. It is unreliable for photos taken almost from the front.

### 🖼️ Outside area

- **Crop** keeps only the marked rectangle.
- **Show outside** adds the surroundings, by a margin in percent. Only the real photo is used, never a fill colour. Where the photo ends, the margin ends too.

### 🔍 Resampling

**Bicubic** is sharper, **Bilinear** is smoother.

<br clear="all">

<p align="center"><img src="docs/images/crop_or_outside.jpg" width="760" alt="The same picture exported with Crop and with Show outside"></p>

## 💾 Export

| Setting | What it does |
|---|---|
| **Width** | Width of the corrected rectangle. **Auto** roughly keeps the detail of the photo. There are buttons for 640 to 3840 pixels. |
| **Format** | JPG with adjustable quality, PNG without loss, or both |
| **Keep basic EXIF** | Copies the date and camera data into the JPG. The GPS position is never copied. |
| **Comparison sheet** | Original, result, points and settings on one page, as an image and/or PDF |
| **File name** | Taken from the photo, and editable |

The files are called `name_rectified.jpg`, `name_comparison.jpg` and `name_comparison.pdf`. Your original photo is never changed.

In **Chrome and Edge** you choose the folder. If a file already exists, you can overwrite it or keep both. In **Firefox and Safari** the files go to the download folder, because these browsers do not let web pages choose one.

<p align="center"><img src="docs/images/comparison_sheet.jpg" width="560" alt="A comparison sheet with the marked photo, the corrected board and the list of points and settings"><br><sub>A comparison sheet</sub></p>

## 🧠 How it works

<p align="center"><img src="docs/images/how_it_works.jpg" width="100%" alt="Three steps: mark the points, lay a curved grid over the photo, make the grid straight"></p>

1. **Mark.** Four corners fix the perspective, the midpoints fix the curvature.
2. **Map.** For every pixel of the new picture, the program calculates where it lies in the photo.
3. **Resample.** The colour is interpolated from the neighbouring pixels of the original, in full resolution.

<details>
<summary>🔬 <b>The mathematics</b></summary>

<br>

The four corners define a homography $h(u,v)$, the exact perspective transform of a flat rectangle. The midpoints add a smooth correction on top of it:

$$p(u,v) = h(u,v) + \sum_{j=1}^{4} N_j(\xi,\eta)\,D_j, \qquad \xi = 2u-1,\quad \eta = 2v-1$$

$D_j$ is the distance by which you moved midpoint $j$ from its perspective position. $N_j$ are the quadratic edge functions known from the 8-node element of the finite element method, for example $N_{top} = \tfrac12(1-\xi^2)(1-\eta)$. Each of them is 1 at its own midpoint and 0 at the other seven points.

So the mapping passes exactly through all eight points, and with untouched midpoints it is the pure perspective transform.

**Estimate** uses the method of Zhang and He (*Whiteboard scanning and image enhancement*).

The preview is drawn by the graphics card with WebGL 2, or by the processor if that is not available. The export is calculated in the background in full resolution. When the picture is reduced, it is supersampled, so that fine lines do not flicker or break.

</details>

## 📏 Accuracy

The positions of all details in the sample pictures are known, so the error of the corrected picture can be measured. This is the average distance (RMS) from the correct position:

| Sample picture | Corrected size | 4 points | 8 points |
|---|---|---|---|
| Chalkboard | 1641 × 821 px | 25.7 px | **14.1 px** |
| Whiteboard | 1457 × 971 px | 14.7 px | **7.8 px** |
| Framed picture | 850 × 1133 px | 6.7 px | **3.4 px** |
| Projection screen | 1413 × 795 px | 9.1 px | **5.0 px** |

These values are for perfectly placed points. The lens distortion of the samples is stronger than in most phone photos. Eight points make the **edges** straight and roughly halve the error **inside** the picture, but they do not remove it completely. Without lens distortion, four points are already exact.

## 🚧 Limitations

- 🖱️ **Mouse and keyboard only.** It is not made for touch screens or phones.
- 🌍 **Browsers.** Tested in Chrome on Windows 11. Edge uses the same engine. Firefox and Safari should work, but have not been tested.
- 📁 **File types.** JPG, PNG, WebP, BMP, GIF and AVIF. HEIC, RAW and TIFF usually cannot be opened.
- 🎨 **Colour.** Everything is processed as 8-bit sRGB. Colour profiles are not kept.
- 🐟 **Strong lens distortion.** The midpoints correct gentle bending, not fisheye pictures.
- 📜 **Flat objects only.** Crumpled or rolled paper cannot be flattened.
- 📦 **Size.** Up to 16 384 pixels per side and about 100 megapixels. The program asks before it loads a very large photo.

## 🛠️ Troubleshooting

| Problem | Solution |
|---|---|
| Clicking does not place a point | Hold <kbd>Ctrl</kbd> while you click. A plain drag moves the picture. |
| The result is mirrored or twisted | Place the corners in this order: top-left, top-right, bottom-right, bottom-left |
| The result looks stretched | Try **Estimate**, or type the true aspect ratio |
| The edges are still bent | Switch on **Edge midpoints** and zoom in to place them |
| The photo lies on its side | Rotate it with the buttons above the photo before you place the points |
| The folder cannot be chosen | Chrome and Edge can refuse special folders such as *Desktop* or *Documents*. Create a subfolder there. |
| iPhone photos (HEIC) do not open | Convert them to JPG first |

Something else? Please [open an issue](../../issues). Do not attach private photos: issues are public.

## 🔒 Privacy

RectiQuadCrop makes no network requests. It contains no analytics and no code from third parties. Your photos are processed on your own computer and are never uploaded, in the online version either. Only your last settings, such as the theme, are stored in your browser.

## 🧰 For developers

`index.html` is generated from the parts in `src/`. You only need [Node.js](https://nodejs.org), there are no packages to install:

```
node build.mjs
node tests/core.test.mjs
node tests/io.test.mjs
```

| Path | Purpose |
|---|---|
| `index.html` | The finished program, the only file you need to use it |
| `src/` | Source code and the pictures of the built-in Help |
| `build.mjs` | Puts the parts together into `index.html` |
| `tests/` | Automated tests |
| `examples/` | Computer-generated sample photos |
| `docs/` | Pictures for this page and the [developer notes](docs/DEVELOPMENT.md) |

The changes of each version are listed in the [changelog](CHANGELOG.md).

## 💡 How it was made

The idea, the concept and the description of all functions are Attila Kossa's own work. The program was then written by the AI models Claude Fable 5.2 and Claude Opus 5.6 (Anthropic) from that description, and refined with Attila's testing and feedback over several iterations.

## 📄 Licence

Copyright © 2026 Attila KOSSA.

- ✅ **Use it** for free, for any purpose, private or commercial. The pictures you make are yours.
- ✅ **Share** unmodified copies free of charge, together with the licence text.
- ❌ **Do not distribute modified versions** without written permission.

The full text is in [LICENSE](LICENSE).

## 💚 Support

If RectiQuadCrop saves you time, give it a ⭐ so that others can find it.

<!--
To add a donation button, replace YOUR_USERNAME, then delete this line and the two comment marks around the block.

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support-FFDD00?logo=buymeacoffee&logoColor=black)](https://www.buymeacoffee.com/YOUR_USERNAME)
-->
