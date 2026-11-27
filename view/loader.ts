// The small script registered as each view's HTML. Noteral caps view HTML at 400 KB, and
// Excalidraw is bigger than that, so the view asks the plugin for the real bundle. It arrives in
// pieces (one message is capped at 512 KB): base64 of deflated JSON { js, css, fonts }.
// The loader unpacks it, routes Excalidraw's font loading to the embedded fonts, and runs it.

import { inflateSync, strFromU8 } from "fflate";

declare const noteral: any;

interface Pack {
  js: string;
  css: string;
  fonts: Record<string, string>;
}

interface Chunk {
  rid: string;
  i: number;
  n: number;
  data: string;
  options?: Record<string, unknown>;
  drawingType?: string;
}

const w = window as any;
const MODE: string = w.__XMODE || "drawing";
const root = document.getElementById("root")!;

function fail(message: string) {
  root.innerHTML = "";
  const box = document.createElement("div");
  box.className = "x-boot is-error";
  box.textContent = message;
  root.appendChild(box);
}

function toBytes(text: string): Uint8Array {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// Plugin views may not fetch anything, data: URLs included. Excalidraw fetches fonts to embed
// them in SVG exports, so answer data: URLs here.
function patchFetch() {
  const original = w.fetch ? w.fetch.bind(w) : null;
  w.fetch = (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
    if (typeof url === "string" && url.startsWith("data:")) {
      const comma = url.indexOf(",");
      const meta = url.slice(5, comma);
      const body = url.slice(comma + 1);
      const bytes = meta.endsWith(";base64") ? toBytes(body) : new TextEncoder().encode(decodeURIComponent(body));
      const type = meta.replace(/;base64$/, "") || "application/octet-stream";
      return Promise.resolve(new Response(bytes as BlobPart, { status: 200, headers: { "Content-Type": type } }));
    }
    if (!original) return Promise.reject(new TypeError("fetch is not available"));
    return original(input, init);
  };
}

function start(parts: string[], options: Record<string, unknown>, drawingType: string) {
  let pack: Pack;
  try {
    pack = JSON.parse(strFromU8(inflateSync(toBytes(parts.join("")))));
  } catch (err) {
    fail(`Excalidraw could not be unpacked: ${err}`);
    return;
  }
  const fonts = pack.fonts;
  // The build rewrites Excalidraw's font paths to __XFONT("./fonts/…") calls.
  w.__XFONT = (path: string) => {
    const key = path.replace(/^\.?\//, "");
    return fonts[key] ? `data:font/woff2;base64,${fonts[key]}` : path;
  };
  // Only used for fonts we don't ship (the CJK fallback); those quietly fail to load.
  w.EXCALIDRAW_ASSET_PATH = "https://excalidraw.invalid/";
  w.__XBOOT = { mode: MODE, options, drawingType };
  patchFetch();

  const style = document.createElement("style");
  style.textContent = pack.css;
  document.head.appendChild(style);

  root.innerHTML = "";
  const script = document.createElement("script");
  script.textContent = pack.js;
  document.body.appendChild(script);
}

let rid: string | null = null;
let parts: string[] = [];
let got = 0;
let total = 0;
let lastChunk = 0;
let options: Record<string, unknown> = {};
let drawingType = "excalidraw.drawing";
let done = false;

const ask = () => noteral.post("bundle:get", { mode: MODE });

const off = noteral.onMessage((m: { name: string; payload: Chunk }) => {
  if (done || m.name !== "bundle:chunk") return;
  const p = m.payload;
  if (!p || typeof p.data !== "string") return;
  if (rid == null) rid = p.rid;
  if (p.rid !== rid) return;
  lastChunk = Date.now();
  total = p.n;
  if (p.options) options = p.options;
  if (p.drawingType) drawingType = p.drawingType;
  if (parts[p.i] == null) {
    parts[p.i] = p.data;
    got++;
  }
  if (got === total) {
    done = true;
    off();
    window.clearInterval(timer);
    start(parts, options, drawingType);
  }
});

// The plugin may still be starting when the view opens; keep asking until pieces arrive, and
// start over if a transfer stalls.
let waited = 0;
const timer = window.setInterval(() => {
  if (done) return;
  waited += 1500;
  if (rid != null && Date.now() - lastChunk < 4000) return;
  rid = null;
  parts = [];
  got = 0;
  if (waited >= 20000 && waited < 21500) fail("Waiting for the Excalidraw plugin… Is it enabled?");
  ask();
}, 1500);
ask();
