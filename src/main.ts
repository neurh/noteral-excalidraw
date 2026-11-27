// Excalidraw for Noteral.
//
// Adds three things, all running the real Excalidraw editor in Noteral's sandboxed views:
//   - "Excalidraw drawing": a page type in the tree that opens as a full-page whiteboard
//   - "Excalidraw sketch":  a block for drawing inline, inside any page
//   - "Excalidraw embed":   a block that shows a live preview of a drawing page
//
// The editor itself lives in view/ and is built into src/generated/ by scripts/build-view.mjs.

import { Plugin, register } from "./noteral";
import type { MenuContext } from "@noteral/sdk";
import { LOADER_JS } from "./generated/loader";
import { PACK } from "./generated/pack";

const DRAWING = "excalidraw.drawing";
const SKETCH = "excalidraw.sketch";
const EMBED = "excalidraw.embed";

/** Settings the views use (the library is saved under its own key next to them). */
const OPTION_DEFAULTS = {
  theme: "auto",
  grid: false,
  snap: false,
  font: "excalifont",
  saveDelay: 600,
  sketchHeight: 420,
  imageMaxSide: 1600,
  welcome: true,
};
type Options = typeof OPTION_DEFAULTS;
const OPTION_KEYS = Object.keys(OPTION_DEFAULTS) as (keyof Options)[];

const BOOT_CSS = `
.x-boot{display:flex;align-items:center;justify-content:center;gap:10px;min-height:120px;height:100%;
  font:13px/1.4 var(--font-ui,system-ui,sans-serif);color:var(--text-muted,#888)}
.x-boot::before{content:"";width:14px;height:14px;border-radius:50%;border:2px solid currentColor;
  border-right-color:transparent;animation:x-spin .8s linear infinite}
.x-boot.is-error{color:#e03131}.x-boot.is-error::before{display:none}
html[data-xmode=drawing],html[data-xmode=drawing] body,html[data-xmode=drawing] #root{height:100%;margin:0}
@keyframes x-spin{to{transform:rotate(360deg)}}`;

function viewHtml(mode: "drawing" | "sketch" | "embed", minHeight: number): string {
  return (
    `<style>${BOOT_CSS}#root>.x-boot{min-height:${minHeight}px}</style>` +
    `<div id="root"><div class="x-boot">Loading Excalidraw…</div></div>` +
    `<script>window.__XMODE=${JSON.stringify(mode)};document.documentElement.dataset.xmode=${JSON.stringify(mode)};</script>` +
    `<script>${LOADER_JS}</script>`
  );
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

class ExcalidrawPlugin extends Plugin {
  private options: Options = { ...OPTION_DEFAULTS };
  private transfers = 0;

  async onload() {
    this.options = await this.readOptions();

    // Views ask for the editor bundle, report saves (for live embeds) and library changes.
    this.onViewMessage((name, payload, view) => {
      if (name === "bundle:get") return this.sendBundle(view);
      if (name === "scene:saved") return this.app.views.post({ name: "scene:saved", payload });
      if (name === "library:changed") return this.app.views.post({ name: "library:changed", payload });
    });

    this.onOptionsChange(async (_all, changed) => {
      if (!changed.some((key) => (OPTION_KEYS as string[]).includes(key))) return;
      this.options = await this.readOptions();
      await this.app.views.post({ name: "options", payload: { options: this.options } });
    });

    const sketchHeight = this.options.sketchHeight;
    await Promise.all([
      this.app.nodes.registerType({
        type: DRAWING,
        title: "Excalidraw drawing",
        description: "A whiteboard for diagrams, sketches and wireframes.",
        icon: "lucide:pencil-ruler",
        html: viewHtml("drawing", 200),
        defaultData: {},
        layout: "full",
      }),
      this.app.blocks.registerType({
        type: SKETCH,
        title: "Excalidraw sketch",
        description: "Draw right inside the page.",
        icon: "lucide:pencil-ruler",
        keywords: ["excalidraw", "draw", "drawing", "sketch", "whiteboard", "diagram", "canvas"],
        html: viewHtml("sketch", sketchHeight),
        defaultData: {},
        height: clamp(sketchHeight + 14, 120, 2000, 434),
      }),
      this.app.blocks.registerType({
        type: EMBED,
        title: "Excalidraw embed",
        description: "Show a drawing page here. It updates as the drawing changes.",
        icon: "lucide:shapes",
        keywords: ["excalidraw", "drawing", "embed", "diagram", "whiteboard", "preview"],
        html: viewHtml("embed", 120),
        defaultData: {},
        height: 160,
      }),
    ]);

    this.addCommand({ id: "new-drawing", title: "Excalidraw: New drawing", run: () => this.newDrawing() });
    this.addCommand({ id: "insert-sketch", title: "Excalidraw: Insert sketch", run: () => this.insertSketch() });
    this.addCommand({ id: "embed-drawing", title: "Excalidraw: Embed a drawing", run: () => this.embedDrawing() });
    this.addCommand({ id: "open-drawing", title: "Excalidraw: Open a drawing", run: () => this.openDrawing() });

    this.addMenuItem({
      id: "tree-new-drawing",
      menu: "tree",
      title: "New Excalidraw drawing",
      icon: "pencil-ruler",
      kinds: ["page", "folder", "custom"],
      run: (ctx: MenuContext) => this.newDrawing(ctx.pageId || undefined),
    });
    this.addMenuItem({
      id: "tree-duplicate-drawing",
      menu: "tree",
      title: "Duplicate drawing",
      icon: "copy",
      nodeTypes: [DRAWING],
      run: (ctx: MenuContext) => this.duplicate(ctx.pageId || ""),
    });
    this.addMenuItem({
      id: "page-embed-drawing",
      menu: "page",
      title: "Embed in a page…",
      icon: "shapes",
      nodeTypes: [DRAWING],
      run: (ctx: MenuContext) => this.embedInto(ctx.pageId || ""),
    });
  }

  onunload() {
    // Commands, menus, events and views are cleaned up by Noteral.
  }

  private async readOptions(): Promise<Options> {
    const saved = await this.getOptions<Record<string, unknown>>();
    const merged: Record<string, unknown> = { ...OPTION_DEFAULTS };
    for (const key of OPTION_KEYS) if (saved[key] !== undefined && saved[key] !== null && saved[key] !== "") merged[key] = saved[key];
    merged.saveDelay = clamp(merged.saveDelay, 150, 5000, OPTION_DEFAULTS.saveDelay);
    merged.sketchHeight = clamp(merged.sketchHeight, 180, 1600, OPTION_DEFAULTS.sketchHeight);
    merged.imageMaxSide = clamp(merged.imageMaxSide, 400, 4096, OPTION_DEFAULTS.imageMaxSide);
    return merged as Options;
  }

  /** Sends the editor bundle to one view, in pieces under the 512 KB message cap. */
  private async sendBundle(fullKey: string) {
    // view:message gives the full key ("plugin:<id>:<type>#<instance>"); views.post adds the
    // "plugin:<id>:" part itself in Noteral 2.1 and earlier, so pass only the rest.
    const view = fullKey.replace(/^plugin:[^:]+:/, "");
    const rid = `${Date.now().toString(36)}-${++this.transfers}`;
    for (let i = 0; i < PACK.length; i++) {
      await this.app.views.post({
        name: "bundle:chunk",
        view,
        payload: i === 0 ? { rid, i, n: PACK.length, data: PACK[i], options: this.options, drawingType: DRAWING } : { rid, i, n: PACK.length, data: PACK[i] },
      });
    }
  }

  private async drawings() {
    const pages = await this.app.pages.list({ limit: 2000 });
    return pages.filter((page) => page.nodeType === DRAWING && !page.deleted);
  }

  private async pickDrawing(title: string): Promise<string | null> {
    const drawings = await this.drawings();
    if (!drawings.length) {
      await this.notify("There are no Excalidraw drawings yet. Run “Excalidraw: New drawing” first.");
      return null;
    }
    drawings.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return this.app.ui.pick({ title, items: drawings.map((page) => ({ id: page.id, label: page.title || "Untitled drawing" })) });
  }

  private async newDrawing(parentId?: string) {
    await this.app.nodes.create({ type: DRAWING, title: "Untitled drawing", parentId, open: true });
  }

  private async openDrawing() {
    const pageId = await this.pickDrawing("Open a drawing");
    if (pageId) await this.app.navigation.openPage({ pageId });
  }

  private async duplicate(pageId: string) {
    if (!pageId) return;
    const [node, page] = await Promise.all([this.app.nodes.getData({ pageId }), this.app.pages.get({ pageId })]);
    await this.app.nodes.create({
      type: DRAWING,
      title: `${page?.title || "Untitled drawing"} copy`,
      parentId: page?.parentId || undefined,
      data: node.data,
      open: true,
    });
  }

  /** Inserts after the cursor's block when there is one, else at the end of the page. */
  private async insertBlock(type: string, data: unknown) {
    const active = await this.app.editor.getActive();
    if (!active || !active.editable) {
      await this.notify("Open a page to insert into first.");
      return;
    }
    let after: string | undefined;
    try {
      after = (await this.app.editor.getSelection()).cursorBlockId || undefined;
    } catch {
      after = undefined;
    }
    await this.app.blocks.insert({ type, data, after });
  }

  private insertSketch() {
    return this.insertBlock(SKETCH, {});
  }

  private async embedDrawing() {
    const pageId = await this.pickDrawing("Embed a drawing");
    if (pageId) await this.insertBlock(EMBED, { pageId });
  }

  /** From a drawing's page menu: choose a regular page and add an embed of the drawing to it. */
  private async embedInto(drawingId: string) {
    if (!drawingId) return;
    const pages = (await this.app.pages.list({ kind: "page", limit: 2000 })).filter((page) => !page.deleted);
    if (!pages.length) {
      await this.notify("There are no pages to embed into.");
      return;
    }
    pages.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const target = await this.app.ui.pick({ title: "Embed this drawing in…", items: pages.map((page) => ({ id: page.id, label: page.title || "Untitled" })) });
    if (!target) return;
    await this.app.navigation.openPage({ pageId: target });
    // The editor needs a moment to open the page before blocks can be inserted into it.
    for (let attempt = 0; attempt < 20; attempt++) {
      const active = await this.app.editor.getActive();
      if (active && active.id === target && active.editable) {
        await this.app.blocks.insert({ type: EMBED, data: { pageId: drawingId } });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    await this.notify("The page didn't open in time. Run “Excalidraw: Embed a drawing” from it instead.", "error");
  }
}

register(ExcalidrawPlugin);
