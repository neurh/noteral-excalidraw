# Excalidraw for Noteral

The real [Excalidraw](https://excalidraw.com) whiteboard inside Noteral: whole drawing pages,
inline sketches in your notes, and live previews of a drawing on any page.

![A drawing page and a live embed of it](docs/screenshot.png)

## What you get

- **Drawing pages.** A new page type in the sidebar with the full Excalidraw editor: shapes,
  arrows and bindings, freehand, text, images, frames, the command palette, search and the
  hand-drawn fonts. Create one with **Excalidraw: New drawing**, or right-click a page in the
  tree for **New Excalidraw drawing** or **Duplicate drawing**.
- **Sketch blocks.** **Excalidraw: Insert sketch** drops a small canvas into the page you're
  writing. Drag its bottom edge to resize it, and it keeps that height.
- **Live embeds.** **Excalidraw: Embed a drawing** (or **Embed this drawing in…** on a drawing
  page) shows a drawing as an SVG preview that updates while someone edits it. Click **Open**
  to go to the drawing, or **Change** to pick another one.
- **One shared library** for all your drawings, saved with the plugin's settings.
- **Copy out**: SVG (fonts included), PNG, or Excalidraw JSON, for the selection or the whole
  scene. **Paste Excalidraw JSON** brings in shapes from excalidraw.com or another app.
- **Follows Noteral**: light and dark theme, read-only pages, and the same drawing open in two
  panes stays in sync.
- **Settings**: theme, default font, grid, snapping, sketch height, autosave delay and the
  largest image size (bigger images are scaled down so drawings stay small).

## Works offline, keeps your data local

Excalidraw, its fonts and the view code ship inside `main.js`; nothing is loaded from the
internet and nothing leaves your device. Drawings are stored in your workspace like any other
page or block.

### Permissions

| Permission | Why |
| --- | --- |
| nodes, blocks | Add the drawing page type and the sketch and embed blocks |
| pages.read, pages.write | Read and save drawings, list them for the embed picker |
| editor.read, editor.write | Insert sketches and embeds at your cursor |
| navigation | Open a drawing from an embed or a command |
| clipboard | Copy as SVG/PNG/JSON and paste Excalidraw JSON |
| settings.read, settings.write | Read your settings and save the shared library |
| ui.modal, ui.notify | Pick a drawing, show short messages |

## Writing drawings from scripts or other plugins

Page and block data is stored compressed (`{ v: 1, z: "<base64 deflate>", n, h? }`, about 8–15×
smaller than raw JSON), but the plugin also reads plain scenes, so you can write a drawing with
`nodes.setData` and skip the compression:

```js
// an .excalidraw file's contents
{ elements: [...], appState: {...}, files: {...} }

// or element skeletons: they're turned into full elements and saved back
{ elements: [
  { type: "rectangle", id: "a", x: 0, y: 0, width: 160, height: 80, label: { text: "Idea" } },
  { type: "ellipse", id: "b", x: 300, y: 0, width: 140, height: 80, label: { text: "Ship" } },
  { type: "arrow", x: 165, y: 40, width: 130, height: 0, start: { id: "a" }, end: { id: "b" } },
] }
```

## Limits

- A drawing page holds up to 1 MB of compressed data and a sketch block up to 200 KB. The status
  badge warns before a save would go over.
- Collaboration links, excalidraw.com sharing and the AI and Mermaid tools are left out.
  Chinese, Japanese and Korean handwriting (Xiaolai) uses the system font, because that font
  alone is 13 MB.

## Develop

```sh
npm install
npm run build        # view (Excalidraw + fonts) → src/generated, then src/main.ts → main.js
npm test             # end-to-end test in headless Chromium against a fake Noteral host
npm run check        # validate manifest.json and the build, like the store does
```

`scripts/build-view.mjs` bundles `view/` (React + Excalidraw) and its fonts into one compressed
pack that `main.ts` streams to each view when it starts. Views run in a sandboxed frame with a
strict CSP, so the loader turns fonts into `data:` URLs and runs Excalidraw's font subsetting on
the main thread.

`npm test` needs the Noteral app source (set `NOTERAL_SRC` to its `frontend/src`) because it
mounts views with Noteral's own `viewSrcdoc`, plus Playwright's Chromium (`PLAYWRIGHT_CORE`,
`CHROME`). `SCREENSHOT=1 npm test` regenerates `docs/screenshot.png`.

To try a build, zip `manifest.json` and `main.js` and use **Plugins → Install from file** in
Noteral.

## Publish

Needs the GitHub CLI (`gh auth login`).

```sh
npm run release      # bump the version, tag, push and publish a GitHub Release
npm run submit       # first time only: open the pull request that lists it in the store
```

## License

MIT. Bundles Excalidraw (MIT) and its fonts, which keep their own open licenses (SIL OFL 1.1,
and MIT for Comic Shanns); see `LICENSE`.
