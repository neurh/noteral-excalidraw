// End-to-end test: runs main.js and its views in headless Chromium inside a fake Noteral host
// (test/host.ts) that mounts views with Noteral's real viewSrcdoc (CSP, sandbox, bridge).
//
//   node test/run.mjs            (needs NOTERAL_SRC pointing at the Noteral app checkout)

import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const noteral = process.env.NOTERAL_SRC || path.resolve(root, "../../Noteral/frontend/src");
const out = path.join(root, "test/out");
fs.mkdirSync(out, { recursive: true });

const customizations = fs.readFileSync(path.join(noteral, "lib/customizations.ts"), "utf8");
const tokenNames = [...customizations.slice(customizations.indexOf("const TOKEN_GROUPS")).matchAll(/\[\s*"[a-z]+",\s*"([a-z0-9-]+)"/g)].map((m) => m[1]);

await esbuild.build({
  entryPoints: [path.join(root, "test/host.ts")],
  bundle: true,
  format: "iife",
  outfile: path.join(out, "host.js"),
  logLevel: "warning",
  plugins: [
    {
      name: "noteral-src",
      setup(b) {
        b.onResolve({ filter: /^noteral-viewframe$/ }, () => ({ path: path.join(noteral, "lib/viewFrame.ts") }));
        b.onResolve({ filter: /^\.\/customizations$/ }, () => ({ path: "customizations", namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: `export const TOKEN_NAMES = ${JSON.stringify(tokenNames)};`, loader: "js" }));
      },
    },
  ],
});

const manifest = fs.readFileSync(path.join(root, "manifest.json"), "utf8");
const theme = (dark) => `
:root{--font-ui:system-ui,sans-serif;--font-mono:monospace;--bg:${dark ? "#1e1e1e" : "#ffffff"};--bg-raised:${dark ? "#252525" : "#fafafa"};
--bg-sunken:${dark ? "#181818" : "#f3f3f3"};--bg-hover:${dark ? "#2e2e2e" : "#eeeeee"};--text:${dark ? "#e6e6e6" : "#1f1f1f"};
--text-muted:${dark ? "#a0a0a0" : "#6b6b6b"};--text-faint:#999;--border:${dark ? "#333" : "#e3e3e3"};--border-strong:${dark ? "#444" : "#d0d0d0"};
--accent:#6965db;--accent-deep:#5b57d1;--accent-softer:rgba(105,101,219,.15);--radius-sm:6px;--radius-md:10px;--selection:rgba(105,101,219,.3)}
body{margin:0;background:var(--bg);color:var(--text);font-family:var(--font-ui)}
#wrap{display:grid;grid-template-columns:1fr 520px;height:100vh}#main{height:100vh;border-right:1px solid var(--border)}#side{overflow:auto;padding:12px;display:flex;flex-direction:column;gap:12px}`;
const page = (dark) => `<!doctype html><html data-theme="${dark ? "dark" : "light"}"><head><meta charset="utf-8"><style>${theme(dark)}</style></head>
<body><div id="wrap"><div id="main"></div><div id="side"></div></div>
<script>window.__manifest=${manifest};</script><script src="host.js"></script><script src="../../main.js"></script></body></html>`;
fs.writeFileSync(path.join(out, "index.html"), page(false));
fs.writeFileSync(path.join(out, "dark.html"), page(true));

const require = createRequire(import.meta.url);
const pwPath = process.env.PLAYWRIGHT_CORE || "playwright-core";
const { chromium } = require(pwPath);
const executablePath = process.env.CHROME || undefined;

const browser = await chromium.launch({ executablePath, headless: true });
const results = [];
const ok = (name, pass, detail = "") => {
  results.push({ name, pass, detail });
  console.log(`${pass ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 20000, step = 100) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeout) return v;
    await wait(step);
  }
}

try {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1400 } });
  const tab = await ctx.newPage();
  const consoleErrors = [];
  tab.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text().slice(0, 300));
  });
  tab.on("pageerror", (e) => consoleErrors.push(`pageerror: ${String(e).slice(0, 300)}`));
  await tab.goto(pathToFileURL(path.join(out, "index.html")).href);
  await tab.evaluate(() => window.__loaded);
  const d0 = await tab.evaluate(() => window.__h.dump());
  const icons = await tab.evaluate(() => [...window.__h.state.types.values()].map((t) => t.icon));
  ok("page and block type icons use the lucide: form", icons.every((i) => /^lucide:[a-z0-9-]+$/.test(i)), icons.join(", "));
  ok("registers types, commands, menus", d0.types.length === 3 && d0.commands.length === 4 && d0.menus.length === 3, JSON.stringify([d0.types, d0.commands, d0.menus]));

  // ── drawing page ──
  await tab.evaluate(() => window.__h.run("new-drawing"));
  const pageId = await tab.evaluate(() => window.__h.state.opened[0]);
  ok("new-drawing creates and opens a page", !!pageId, pageId);
  const t0 = Date.now();
  await tab.evaluate((id) => window.__h.mountNode(id), pageId);
  const drawingFrame = await waitFor(async () => {
    for (const f of tab.frames()) {
      if (f === tab.mainFrame()) continue;
      if (await f.$(".excalidraw .App-menu_top, .excalidraw canvas.interactive").catch(() => null)) return f;
    }
    return null;
  });
  ok("Excalidraw boots in the sandboxed page view", !!drawingFrame, `${Date.now() - t0} ms`);
  if (!drawingFrame) throw new Error("no editor");
  await wait(800);

  // draw a rectangle and a text
  const box = await (await tab.$("#main iframe")).boundingBox();
  await drawingFrame.press("body", "r").catch(() => undefined);
  await tab.keyboard.press("r");
  await tab.mouse.move(box.x + 300, box.y + 250);
  await tab.mouse.down();
  await tab.mouse.move(box.x + 520, box.y + 400, { steps: 8 });
  await tab.mouse.up();
  await tab.keyboard.press("Escape");
  await tab.keyboard.press("t");
  await tab.mouse.click(box.x + 330, box.y + 500);
  await wait(200);
  await tab.keyboard.type("Hello Noteral");
  await tab.keyboard.press("Escape");
  const saved = await waitFor(() => tab.evaluate((id) => {
    const d = window.__h.state.nodeData.get(id);
    return d && typeof d.z === "string" && d.n >= 2 ? d : null;
  }, pageId), 5000);
  ok("drawing saves compact data to the page", !!saved, saved ? `n=${saved.n}, ${JSON.stringify(saved).length} chars` : "nothing saved");

  const fonts = await drawingFrame.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family);
  });
  ok("hand-drawn font loads from embedded data", fonts.some((f) => /Excalifont/.test(f)), [...new Set(fonts)].join(", "));

  await tab.screenshot({ path: path.join(out, "drawing.png") });

  // ── embed ──
  await tab.evaluate((id) => window.__h.mountBlock("excalidraw.embed", "blk-embed", { pageId: id }), pageId);
  const embedFrame = await waitFor(async () => {
    for (const f of tab.frames()) if (await f.$(".x-svg svg").catch(() => null)) return f;
    return null;
  });
  ok("embed renders an SVG preview", !!embedFrame);
  const countText = async () => embedFrame ? embedFrame.evaluate(() => document.querySelectorAll(".x-svg svg rect, .x-svg svg path").length) : 0;
  const before = await countText();
  // draw an ellipse in the drawing; embed should update live
  await tab.mouse.click(box.x + 900, box.y + 120).catch(() => undefined);
  await tab.keyboard.press("o");
  await tab.mouse.move(box.x + 600, box.y + 200);
  await tab.mouse.down();
  await tab.mouse.move(box.x + 700, box.y + 300, { steps: 6 });
  await tab.mouse.up();
  const after = await waitFor(async () => {
    const n = await countText();
    return n > before ? n : 0;
  }, 5000);
  ok("embed updates live when the drawing changes", after > before, `${before} -> ${after}`);

  // ── sketch block ──
  await tab.evaluate(() => window.__h.mountBlock("excalidraw.sketch", "blk-sketch", {}));
  const sketchFrame = await waitFor(async () => {
    for (const f of tab.frames()) if (await f.$(".x-sketch .excalidraw canvas").catch(() => null)) return f;
    return null;
  });
  ok("sketch block boots inline", !!sketchFrame);
  await wait(800);
  const sb = await (await tab.$('#side iframe:last-of-type')).boundingBox();
  ok("sketch block auto-sizes to its canvas", sb.height > 380 && sb.height < 470, `${Math.round(sb.height)} px`);
  await tab.mouse.click(sb.x + 200, sb.y + 200);
  await tab.keyboard.press("r");
  await tab.mouse.move(sb.x + 150, sb.y + 150);
  await tab.mouse.down();
  await tab.mouse.move(sb.x + 300, sb.y + 260, { steps: 6 });
  await tab.mouse.up();
  const sketchSaved = await waitFor(() => tab.evaluate(() => {
    const d = window.__h.state.blockData.get("blk-sketch");
    return d && d.z && d.n >= 1 ? d : null;
  }), 5000);
  ok("sketch saves to block data with its height", !!sketchSaved && typeof sketchSaved.h === "number", sketchSaved ? `h=${sketchSaved.h}` : "");

  // ── resize ──
  const handle = await sketchFrame.$(".x-handle");
  await handle.scrollIntoViewIfNeeded();
  const hb = await handle.boundingBox();
  const fb = sb;
  await tab.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await tab.mouse.down();
  for (let dy = 4; dy <= 120; dy += 4) await tab.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 + dy);
  await tab.mouse.up();
  const resized = await waitFor(() => tab.evaluate(() => (window.__h.state.blockData.get("blk-sketch")?.h ?? 0) > 480 && window.__h.state.blockData.get("blk-sketch").h), 4000);
  ok("sketch resizes by dragging and remembers it", !!resized, `h=${resized} handle=${JSON.stringify(hb)} canvas=${await sketchFrame.evaluate(() => document.querySelector(".x-sketch-canvas").style.height)} data=${await tab.evaluate(() => window.__h.state.blockData.get("blk-sketch")?.h)}`);

  // ── options broadcast ──
  await tab.evaluate(() => window.Noteral.app.settings.set({ patch: { theme: "dark" } }));
  const dark = await waitFor(() => drawingFrame.evaluate(() => !!document.querySelector(".excalidraw.theme--dark")), 4000);
  ok("theme setting applies to open views", !!dark);
  await wait(700);
  await tab.screenshot({ path: path.join(out, "dark.png") });
  await tab.evaluate(() => window.Noteral.app.settings.set({ patch: { theme: "auto" } }));

  // ── copy as SVG through the main menu ──
  await tab.mouse.click(box.x + 900, box.y + 700);
  await tab.keyboard.press("Escape");
  await drawingFrame.click(".main-menu-trigger, [data-testid='main-menu-trigger']");
  await wait(200);
  const item = await drawingFrame.$("text=Copy as SVG");
  if (item) await item.click();
  const svg = await waitFor(() => tab.evaluate(() => window.__h.state.clipboard.startsWith("<svg") && window.__h.state.clipboard.length), 5000);
  ok("Copy as SVG puts an SVG with embedded fonts on the clipboard", !!svg && (await tab.evaluate(() => window.__h.state.clipboard.includes("@font-face"))), `${svg} chars`);

  // ── external update (another pane writing data) ──
  const otherScene = { elements: [{ type: "diamond", x: 50, y: 50, width: 120, height: 90 }] };
  await tab.evaluate(({ id, data }) => window.__h.pushProps(`plugin:${window.__manifest.id}:excalidraw.drawing#${id}`, { data, pageId: id, title: "Renamed", editable: true }), { id: pageId, data: otherScene });
  const replaced = await waitFor(() => tab.evaluate((id) => {
    const d = window.__h.state.nodeData.get(id);
    return d && d.n === 1 ? d : null;
  }, pageId), 5000);
  ok("external data (skeleton elements) replaces the scene and is saved back", !!replaced, replaced ? `n=${replaced.n}` : "");

  // ── commands ──
  await tab.evaluate(() => window.__h.run("insert-sketch"));
  await tab.evaluate(() => window.__h.run("embed-drawing"));
  const inserted = await tab.evaluate(() => window.__h.state.inserted);
  ok("insert-sketch and embed-drawing insert blocks at the cursor", inserted.length === 2 && inserted[1].data.pageId && inserted[0].after === "b-cursor", JSON.stringify(inserted));

  // ── a second drawing view re-requests the bundle and boots ──
  const d1 = await tab.evaluate(() => window.__h.dump());
  ok("no host errors", d1.errors.length === 0, d1.errors.join(" | "));
  const errs = consoleErrors.filter((e) => !/excalidraw\.invalid|Failed to fetch font family|ERR_|Content Security Policy|Refused to/.test(e));
  ok("no unexpected console errors", errs.length === 0, errs.slice(0, 5).join(" | "));
  if (consoleErrors.length) fs.writeFileSync(path.join(out, "console.txt"), consoleErrors.join("\n"));
  console.log("notices:", JSON.stringify(d1.notices).slice(0, 400));

  // ── README screenshot: a diagram page written as skeleton elements ──
  if (process.env.SCREENSHOT) {
    const shot = await browser.newPage({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 2 });
    await shot.goto(pathToFileURL(path.join(out, "index.html")).href);
    await shot.evaluate(() => window.__loaded);
    const diagram = { elements: [
      { type: "rectangle", id: "idea", x: 80, y: 120, width: 200, height: 90, backgroundColor: "#ffec99", fillStyle: "solid", roundness: { type: 3 }, label: { text: "Idea" } },
      { type: "rectangle", id: "draft", x: 400, y: 120, width: 200, height: 90, backgroundColor: "#a5d8ff", fillStyle: "solid", roundness: { type: 3 }, label: { text: "Sketch it" } },
      { type: "diamond", id: "review", x: 720, y: 95, width: 180, height: 140, backgroundColor: "#d0bfff", fillStyle: "hachure", label: { text: "Clear?" } },
      { type: "ellipse", id: "ship", x: 730, y: 340, width: 160, height: 90, backgroundColor: "#b2f2bb", fillStyle: "solid", label: { text: "Ship" } },
      { type: "arrow", x: 285, y: 165, width: 110, height: 0, start: { id: "idea" }, end: { id: "draft" } },
      { type: "arrow", x: 605, y: 165, width: 110, height: 0, start: { id: "draft" }, end: { id: "review" } },
      { type: "arrow", x: 810, y: 240, width: 0, height: 95, start: { id: "review" }, end: { id: "ship" }, label: { text: "yes" } },
      { type: "text", x: 90, y: 330, text: "Drawings live in your\nNoteral workspace", fontSize: 28, strokeColor: "#1971c2" },
    ] };
    await shot.evaluate((data) => window.__h.addPage("demo", { title: "Product loop", kind: "custom", nodeType: "excalidraw.drawing", parentId: "" }, data), diagram);
    await shot.evaluate(() => window.__h.mountNode("demo"));
    await shot.evaluate(() => window.__h.mountBlock("excalidraw.embed", "demo-embed", { pageId: "demo" }));
    await waitFor(async () => {
      for (const f of shot.frames()) if (await f.$(".x-svg svg").catch(() => null)) return true;
      return false;
    });
    await wait(1500);
    fs.mkdirSync(path.join(root, "docs"), { recursive: true });
    await shot.screenshot({ path: path.join(root, "docs/screenshot.png") });
  }
} catch (err) {
  ok("test run", false, String(err?.stack || err).slice(0, 600));
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
