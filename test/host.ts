// A stand-in for Noteral used by test/run.mjs. It mounts the plugin's views exactly the way
// Noteral does (viewSrcdoc from the app source: same CSP, sandbox and bridge) and fakes the host
// APIs the plugin and its views call.

// @ts-ignore resolved by the test build to the Noteral source
import { viewSrcdoc } from "noteral-viewframe";

type Json = any;

const state = {
  pages: new Map<string, Json>(),
  nodeData: new Map<string, Json>(),
  blockData: new Map<string, Json>(),
  settings: {} as Record<string, Json>,
  clipboard: "",
  notices: [] as { message: string; kind?: string }[],
  opened: [] as string[],
  calls: [] as string[],
  errors: [] as string[],
  types: new Map<string, Json>(),
  commands: new Map<string, Json>(),
  menus: [] as Json[],
  inserted: [] as Json[],
  picks: [] as (string | null)[],
};

const MAX_MESSAGE = 512 * 1024;
/** View keys are "plugin:<plugin id>:<type>#<instance>", like CustomNodeView and CustomBlock make them. */
const ownerPrefix = () => `plugin:${(window as any).__manifest.id}:`;
const frames = new Map<string, HTMLIFrameElement>();
let viewHandler: ((name: string, payload: Json, view: string) => unknown) | null = null;
let optionsHandler: ((options: Json, changed: string[]) => unknown) | null = null;

function check(perm: string) {
  const manifest = (window as any).__manifest;
  if (perm && !manifest.permissions.includes(perm)) throw new Error(`Missing permission ${perm}`);
}

let seq = 0;
const PERMS: Record<string, string> = {
  "nodes.registerType": "nodes",
  "blocks.registerType": "blocks",
  "nodes.create": "pages.write",
  "nodes.getData": "pages.read",
  "nodes.setData": "pages.write",
  "pages.list": "pages.read",
  "pages.get": "pages.read",
  "editor.getActive": "editor.read",
  "editor.getSelection": "editor.read",
  "blocks.insert": "editor.write",
  "navigation.openPage": "navigation",
  "ui.pick": "ui.modal",
  "ui.notify": "ui.notify",
  "clipboard.writeText": "clipboard",
  "clipboard.readText": "clipboard",
  "settings.get": "settings.read",
  "settings.set": "settings.write",
  "views.post": "",
};

function pageInfo(id: string) {
  const p = state.pages.get(id);
  if (!p) throw new Error(`Page not found: ${id}`);
  return { ...p };
}

async function callMethod(method: string, p: Json): Promise<Json> {
  state.calls.push(method);
  if (!(method in PERMS)) throw new Error(`Harness: unknown method ${method}`);
  check(PERMS[method]);
  switch (method) {
    case "nodes.registerType":
    case "blocks.registerType":
      if (p.html.length > 400_000) throw new Error("html too large");
      state.types.set(p.type, { ...p, kind: method.split(".")[0] });
      return { type: p.type };
    case "nodes.create": {
      const id = `page-${++seq}`;
      state.pages.set(id, { id, title: p.title || "Untitled", kind: "custom", nodeType: p.type, parentId: p.parentId || "", updatedAt: new Date().toISOString() });
      state.nodeData.set(id, p.data ?? {});
      if (p.open) state.opened.push(id);
      return { pageId: id };
    }
    case "nodes.getData":
      return { type: pageInfo(p.pageId).nodeType, data: state.nodeData.get(p.pageId) };
    case "nodes.setData":
      state.nodeData.set(p.pageId, p.data);
      return null;
    case "pages.list":
      return [...state.pages.values()].filter((x) => !p.kind || x.kind === p.kind).slice(0, p.limit ?? 500);
    case "pages.get":
      return pageInfo(p.pageId);
    case "editor.getActive":
      return { id: "doc", title: "Doc", kind: "page", paneId: "main", editable: true };
    case "editor.getSelection":
      return { text: "", blockIds: [], cursorBlockId: "b-cursor" };
    case "blocks.insert": {
      const blockId = `block-${++seq}`;
      state.inserted.push({ ...p, blockId });
      return { blockId };
    }
    case "navigation.openPage":
      state.opened.push(p.pageId);
      return null;
    case "ui.pick":
      return state.picks.length ? state.picks.shift() : p.items[0]?.id ?? null;
    case "ui.notify":
      state.notices.push({ message: p.message, kind: p.kind });
      return null;
    case "clipboard.writeText":
      if (String(p.text).length > 1_000_000) throw new Error("too long");
      state.clipboard = p.text;
      return null;
    case "clipboard.readText":
      return state.clipboard;
    case "settings.get":
      return { ...state.settings };
    case "settings.set": {
      Object.assign(state.settings, p.patch);
      const changed = Object.keys(p.patch);
      if (optionsHandler) void optionsHandler({ ...state.settings }, changed);
      return null;
    }
    case "views.post": {
      const size = JSON.stringify(p).length;
      if (size > MAX_MESSAGE) throw new Error("Message is larger than 512 KB.");
      // Same as Noteral 2.1's views.post: the view key gets "plugin:<id>:" put in front.
      const wanted = p.view ? `${ownerPrefix()}${p.view}` : "";
      let delivered = 0;
      for (const [key, frame] of frames) {
        if (wanted && key !== wanted && !key.startsWith(`${wanted}#`)) continue;
        frame.contentWindow?.postMessage({ __nv: 1, type: "message", name: p.name, payload: p.payload }, "*");
        delivered++;
      }
      return { delivered };
    }
  }
}

// ─── the fake plugin runtime (globalThis.Noteral) ───
const app: any = new Proxy(
  {},
  { get: (_t, ns: string) => new Proxy({}, { get: (_u, m: string) => (params: Json) => callMethod(`${ns}.${m}`, params ?? {}) }) },
);

class Plugin {
  app = app;
  addCommand(c: Json) {
    state.commands.set(c.id, c);
  }
  addMenuItem(item: Json) {
    state.menus.push(item);
    return () => undefined;
  }
  onViewMessage(h: any) {
    viewHandler = h;
    return () => undefined;
  }
  onOptionsChange(h: any) {
    optionsHandler = h;
    return () => undefined;
  }
  async getOptions() {
    return { ...state.settings };
  }
  notify(message: string, kind?: string) {
    return callMethod("ui.notify", { message, kind });
  }
}

let instance: any = null;
(window as any).Noteral = {
  Plugin,
  app,
  call: callMethod,
  NoteralError: Error,
  register(cls: any) {
    instance = new cls();
    (window as any).__loaded = Promise.resolve(instance.onload());
  },
};

// ─── mounting views like CustomNodeView / CustomBlock ───
window.addEventListener("message", async (e) => {
  const entry = [...frames.entries()].find(([, f]) => f.contentWindow === e.source);
  if (!entry) return;
  const [key, frame] = entry;
  const m = e.data;
  if (!m || m.__nv !== 1) return;
  const reply = (msg: Json) => frame.contentWindow?.postMessage({ __nv: 1, ...msg }, "*");
  if (JSON.stringify(m).length > MAX_MESSAGE) {
    state.errors.push(`${key}: message over 512 KB`);
    return;
  }
  switch (m.type) {
    case "post":
      if (viewHandler) void viewHandler(m.name, m.payload, key);
      return;
    case "setData": {
      const size = JSON.stringify({ type: "x", data: m.data }).length;
      const [kind, id] = key.split("#");
      const limit = kind.endsWith("excalidraw.drawing") ? 1_000_000 : 200_000;
      if (size > limit) {
        state.errors.push(`${key}: data over limit (${size})`);
        return;
      }
      if (kind.endsWith("excalidraw.drawing")) state.nodeData.set(id, m.data);
      else state.blockData.set(id, m.data);
      return;
    }
    case "call":
      try {
        const result = await callMethod(m.method, m.params);
        reply({ type: "response", id: m.id, ok: true, result });
      } catch (err: any) {
        reply({ type: "response", id: m.id, ok: false, error: String(err?.message || err) });
      }
      return;
    case "open":
      state.opened.push(m.target);
      return;
    case "resize":
      if (!frame.dataset.fill) frame.style.height = `${Math.max(24, Math.min(2400, Math.ceil(m.height)))}px`;
      return;
    case "error":
      state.errors.push(`${key}: ${m.message}`);
      return;
    case "subscribe":
    case "ready":
      return;
  }
});

function mount(key: string, html: string, props: Json, fill: boolean, surface: string, height: number) {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.cssText = `width:100%;border:0;display:block;height:${fill ? "100%" : `${height}px`}`;
  if (fill) frame.dataset.fill = "1";
  frame.srcdoc = viewSrcdoc({ html, props, fill, surface });
  frames.set(key, frame);
  return frame;
}

const h = {
  state,
  async mountNode(pageId: string, into = "main") {
    const def = state.types.get("excalidraw.drawing");
    const page = pageInfo(pageId);
    const props = { data: state.nodeData.get(pageId), pageId, title: page.title, icon: "", type: def.type, editable: true, layout: "full" };
    const frame = mount(`${ownerPrefix()}excalidraw.drawing#${pageId}`, def.html, props, true, "page", 0);
    document.getElementById(into)!.replaceChildren(frame);
  },
  async mountBlock(type: string, blockId: string, data: Json, into = "side") {
    const def = state.types.get(type);
    state.blockData.set(blockId, data);
    const frame = mount(`${ownerPrefix()}${type}#${blockId}`, def.html, { data, blockId, editable: true, type }, false, "block", def.height ?? 120);
    document.getElementById(into)!.appendChild(frame);
  },
  pushProps(key: string, props: Json) {
    frames.get(key)?.contentWindow?.postMessage({ __nv: 1, type: "props", props }, "*");
  },
  unmount(key: string) {
    frames.get(key)?.remove();
    frames.delete(key);
  },
  run(id: string) {
    return state.commands.get(id).run();
  },
  addPage(id: string, info: Json, data?: Json) {
    state.pages.set(id, { id, ...info });
    if (data !== undefined) state.nodeData.set(id, data);
  },
  dump() {
    return {
      notices: state.notices,
      errors: state.errors,
      opened: state.opened,
      inserted: state.inserted,
      settingsKeys: Object.keys(state.settings),
      types: [...state.types.keys()],
      commands: [...state.commands.keys()],
      menus: state.menus.map((m) => m.id),
    };
  },
};
(window as any).__h = h;
