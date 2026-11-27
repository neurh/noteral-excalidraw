// The Excalidraw view. One bundle serves three surfaces, picked by window.__XMODE:
//   "drawing": a full-pane Excalidraw page (custom tree node)
//   "sketch":  an inline, resizable Excalidraw canvas inside a page (custom block)
//   "embed":   a live preview of a drawing page, inside another page (custom block)

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Excalidraw,
  MainMenu,
  WelcomeScreen,
  CaptureUpdateAction,
  convertToExcalidrawElements,
  exportToBlob,
  exportToSvg,
  hashElementsVersion,
  serializeAsJSON,
  FONT_FAMILY,
} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./view.css";
import { blockHeight, compactScene, decodeData, encodeScene, jsonSize, unpack, type Scene } from "./format";
import { shrinkDataURL } from "./images";

declare const noteral: any;

type Mode = "drawing" | "sketch" | "embed";

interface Options {
  theme: "auto" | "light" | "dark";
  grid: boolean;
  snap: boolean;
  font: string;
  saveDelay: number;
  sketchHeight: number;
  imageMaxSide: number;
  welcome: boolean;
}

interface Boot {
  mode: Mode;
  options: Options;
  drawingType: string;
}

const boot: Boot = (window as any).__XBOOT;
const MODE: Mode = boot.mode;
const DRAWING_TYPE = boot.drawingType;
const INSTANCE = Math.random().toString(36).slice(2);

/** Noteral's caps, minus room for the wrapper JSON around our data. */
const LIMITS: Record<Mode, number> = { drawing: 999_000, sketch: 199_500, embed: 199_500 };

const FONTS: Record<string, number> = {
  excalifont: FONT_FAMILY.Excalifont,
  nunito: FONT_FAMILY.Nunito,
  comic: FONT_FAMILY["Comic Shanns"],
  lilita: FONT_FAMILY["Lilita One"],
  virgil: FONT_FAMILY.Virgil,
  helvetica: FONT_FAMILY.Helvetica,
  cascadia: FONT_FAMILY.Cascadia,
};

const kb = (n: number) => `${Math.round(n / 1024)} KB`;

function useAppTheme(options: Options): "light" | "dark" {
  const [appTheme, setAppTheme] = useState<"light" | "dark">(noteral.theme === "dark" ? "dark" : "light");
  useEffect(() => noteral.onTheme((theme: string) => setAppTheme(theme === "dark" ? "dark" : "light")), []);
  return options.theme === "auto" ? appTheme : options.theme;
}

function useOptions(): Options {
  const [options, setOptions] = useState<Options>(boot.options);
  useEffect(
    () =>
      noteral.onMessage((m: { name: string; payload: any }) => {
        if (m.name === "options" && m.payload && m.payload.options) setOptions((prev) => ({ ...prev, ...m.payload.options }));
      }),
    [],
  );
  return options;
}

function notify(message: string, kind: "info" | "success" | "error" = "info") {
  try {
    void noteral.notify(message, kind);
  } catch {
    /* the host is gone */
  }
}

async function copyText(text: string, what: string) {
  if (text.length > 1_000_000) {
    notify(`${what} is ${kb(text.length)}, over the 1 MB clipboard limit. Select fewer elements, or remove images.`, "error");
    return;
  }
  try {
    await noteral.app.clipboard.writeText({ text });
    notify(`${what} copied to the clipboard.`, "success");
  } catch (err: any) {
    notify(`Could not copy: ${err?.message || err}`, "error");
  }
}

/** Straight arrows and lines written with only a width/height get explicit points. */
function fixLinear(el: any) {
  if ((el?.type !== "arrow" && el?.type !== "line") || Array.isArray(el.points)) return el;
  const w = Number(el.width ?? 100) || 0;
  const h = Number(el.height ?? 0) || 0;
  return w === 0 && h === 0 ? el : { ...el, points: [[0, 0], [w, h]] };
}

/** Turns skeleton elements (made by scripts or the assistant) into full Excalidraw elements. */
function realize(scene: Scene, skeleton: boolean): Scene {
  if (!skeleton) return scene;
  try {
    const raw = (scene.elements as any[]).map(fixLinear);
    return { ...scene, raw, elements: convertToExcalidrawElements(raw as any, { regenerateIds: false }) as any[] } as Scene;
  } catch (err) {
    console.error("[excalidraw] could not convert elements", err);
    return { ...scene, elements: [] };
  }
}

function readScene(data: unknown): { scene: Scene; z: string | null; skeleton: boolean; error?: string } {
  try {
    const decoded = decodeData(data);
    return { scene: realize(decoded.scene, decoded.skeleton), z: decoded.z, skeleton: decoded.skeleton };
  } catch (err: any) {
    return { scene: { elements: [], appState: {}, files: {} }, z: null, skeleton: false, error: String(err?.message || err) };
  }
}

const FAMILY_NAMES: Record<number, string> = { 1: "Virgil", 2: "Helvetica", 3: "Cascadia", 5: "Excalifont", 6: "Nunito", 7: "Lilita One", 8: "Comic Shanns", 9: "Liberation Sans" };

/**
 * Skeleton text is measured when it's converted, which is before Excalidraw has loaded its
 * fonts, so widths come out too small and text gets clipped. Once the fonts are in, convert
 * again and swap the elements in, unless the person has already started editing.
 */
async function refitSkeletonText(api: any, scene: Scene): Promise<boolean> {
  const raw = (scene as any).raw as any[] | undefined;
  const texts = scene.elements.filter((el: any) => el.type === "text");
  if (!raw || !texts.length) return false;
  // Excalidraw itself touches elements on load (bindings), so watch for input, not versions.
  let touched = false;
  const touch = () => (touched = true);
  window.addEventListener("pointerdown", touch, { capture: true, once: true });
  window.addEventListener("keydown", touch, { capture: true, once: true });
  const wanted = new Map<string, string>();
  for (const t of texts as any[]) {
    const name = FAMILY_NAMES[t.fontFamily];
    if (name) wanted.set(name, (wanted.get(name) || "") + (t.text || t.originalText || ""));
  }
  const deadline = Date.now() + 4000;
  const has = (name: string) => [...document.fonts].some((f) => f.family.replace(/["']/g, "") === name);
  while ([...wanted.keys()].some((n) => !has(n)) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  await Promise.all([...wanted].map(([name, text]) => document.fonts.load(`20px "${name}"`, text.slice(0, 2000)).catch(() => undefined)));
  window.removeEventListener("pointerdown", touch, { capture: true });
  window.removeEventListener("keydown", touch, { capture: true });
  if (touched) return false;
  const fresh = convertToExcalidrawElements(raw as any, { regenerateIds: false }) as any[];
  api.updateScene({ elements: fresh, captureUpdate: CaptureUpdateAction.NEVER });
  return true;
}

function selectionOrAll(api: any) {
  const elements = api.getSceneElements();
  const selected = api.getAppState().selectedElementIds || {};
  const picked = elements.filter((el: any) => selected[el.id]);
  return picked.length ? picked : elements;
}

// ─── Editor (drawing page and sketch block) ────────────────────────────────────────────

type SaveState = { kind: "saved" } | { kind: "pending" } | { kind: "too-large"; size: number; limit: number } | { kind: "error"; message: string };

function Editor({ mode }: { mode: "drawing" | "sketch" }) {
  const options = useOptions();
  const theme = useAppTheme(options);
  const apiRef = useRef<any>(null);
  const [api, setApi] = useState<any>(null);
  const [editable, setEditable] = useState<boolean>(noteral.props?.editable !== false);
  const [title, setTitle] = useState<string>(noteral.props?.title || "Drawing");
  const [save, setSave] = useState<SaveState>({ kind: "saved" });
  const [height, setHeight] = useState<number>(() => blockHeight(noteral.props?.data) ?? options.sketchHeight);
  const heightRef = useRef(height);
  heightRef.current = height;

  const initial = useMemo(() => readScene(noteral.props?.data), []);
  const recentZ = useRef<string[]>(initial.z ? [initial.z] : []);
  const lastSig = useRef<string>(initial.skeleton ? "" : `${hashElementsVersion(initial.scene.elements as any)}|${initial.scene.appState.viewBackgroundColor ?? ""}`);
  const timer = useRef<number | null>(null);
  const tooLargeShown = useRef(false);
  const shrunk = useRef(new Set<string>());
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const editableRef = useRef(editable);
  editableRef.current = editable;

  useEffect(() => {
    if (initial.error) notify(`This drawing could not be read: ${initial.error}`, "error");
  }, [initial]);

  const doSave = useCallback(() => {
    timer.current = null;
    const a = apiRef.current;
    if (!a || !editableRef.current) return;
    const scene = compactScene(a.getSceneElementsIncludingDeleted(), a.getAppState(), a.getFiles());
    const stored = encodeScene(scene, mode === "sketch" ? { h: heightRef.current } : undefined);
    const size = jsonSize(stored) + 40;
    const limit = LIMITS[mode];
    if (size > limit) {
      setSave({ kind: "too-large", size, limit });
      if (!tooLargeShown.current) {
        tooLargeShown.current = true;
        notify(`This ${mode === "sketch" ? "sketch" : "drawing"} is ${kb(size)}, over Noteral's ${kb(limit)} limit, so changes aren't being saved. Remove or crop images to save again.`, "error");
      }
      return;
    }
    tooLargeShown.current = false;
    recentZ.current.push(stored.z);
    if (recentZ.current.length > 20) recentZ.current.shift();
    try {
      noteral.setData(stored);
      setSave({ kind: "saved" });
    } catch (err: any) {
      setSave({ kind: "error", message: String(err?.message || err) });
      return;
    }
    if (mode === "drawing") {
      noteral.post("scene:saved", { pageId: noteral.props?.pageId, z: stored.z.length < 400_000 ? stored.z : null });
    }
  }, [mode]);

  const schedule = useCallback(
    (now = false) => {
      if (!editableRef.current) return;
      if (timer.current != null) window.clearTimeout(timer.current);
      setSave((s) => (s.kind === "too-large" ? s : { kind: "pending" }));
      timer.current = window.setTimeout(doSave, now ? 0 : Math.max(150, Number(optionsRef.current.saveDelay) || 600));
    },
    [doSave],
  );

  // Flush a pending save when the view goes away (tab closed, page switched).
  useEffect(() => {
    const flush = () => {
      if (timer.current != null) {
        window.clearTimeout(timer.current);
        doSave();
      }
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [doSave]);

  // Scenes written as skeletons are saved back once as full elements.
  useEffect(() => {
    if (!api || !initial.skeleton) return;
    if (editable) schedule(true);
    void refitSkeletonText(api, initial.scene).then((changed) => changed && editable && schedule(true));
  }, [api]);

  // Changes from outside: the same page open in another pane, a script, undo in the host.
  useEffect(
    () =>
      noteral.onProps((props: any) => {
        setEditable(props?.editable !== false);
        if (typeof props?.title === "string") setTitle(props.title);
        const data = props?.data;
        if (mode === "sketch") {
          const h = blockHeight(data);
          if (h && h !== heightRef.current) setHeight(h);
        }
        const z = data && typeof data === "object" && typeof data.z === "string" ? data.z : null;
        if (z && recentZ.current.includes(z)) return;
        const a = apiRef.current;
        if (!a || data == null) return;
        const next = readScene(data);
        if (next.error) return;
        if (next.z) recentZ.current.push(next.z);
        lastSig.current = `${hashElementsVersion(next.scene.elements as any)}|${next.scene.appState.viewBackgroundColor ?? ""}`;
        const files = Object.values(next.scene.files || {});
        if (files.length) a.addFiles(files);
        a.updateScene({
          elements: next.scene.elements,
          appState: next.scene.appState.viewBackgroundColor ? { viewBackgroundColor: next.scene.appState.viewBackgroundColor } : undefined,
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        // Elements written as skeletons are saved back once as full elements.
        if (next.skeleton) {
          schedule(true);
          void refitSkeletonText(a, next.scene).then((changed) => changed && schedule(true));
        }
      }),
    [mode, schedule],
  );

  // The library is shared by every drawing and saved in the plugin's settings.
  const libraryApplying = useRef(false);
  const libraryKey = useRef<string>("");
  useEffect(() => {
    if (!api) return;
    let alive = true;
    const load = async () => {
      try {
        const saved = await noteral.app.settings.get({});
        const items = Array.isArray(saved?.library) ? saved.library : [];
        const key = JSON.stringify(items.map((i: any) => i.id));
        if (!alive || key === libraryKey.current) return;
        libraryKey.current = key;
        libraryApplying.current = true;
        await api.updateLibrary({ libraryItems: items, merge: false, openLibraryMenu: false });
      } catch (err) {
        console.warn("[excalidraw] library", err);
      } finally {
        window.setTimeout(() => (libraryApplying.current = false), 300);
      }
    };
    void load();
    const off = noteral.onMessage((m: any) => {
      if (m.name === "library:changed" && m.payload?.from !== INSTANCE) void load();
    });
    return () => {
      alive = false;
      off();
    };
  }, [api]);

  const libraryTimer = useRef<number | null>(null);
  const onLibraryChange = useCallback((items: readonly any[]) => {
    const key = JSON.stringify(items.map((i: any) => i.id));
    if (libraryApplying.current || key === libraryKey.current) return;
    libraryKey.current = key;
    if (libraryTimer.current != null) window.clearTimeout(libraryTimer.current);
    libraryTimer.current = window.setTimeout(async () => {
      try {
        await noteral.app.settings.set({ patch: { library: items } });
        noteral.post("library:changed", { from: INSTANCE });
      } catch (err: any) {
        notify(`The library could not be saved: ${err?.message || err}`, "error");
      }
    }, 400);
  }, []);

  const shrinkNewFiles = useCallback(
    (files: Record<string, any>) => {
      const a = apiRef.current;
      if (!a) return;
      for (const file of Object.values(files)) {
        if (!file || shrunk.current.has(file.id)) continue;
        shrunk.current.add(file.id);
        if (typeof file.dataURL !== "string" || file.dataURL.length < 120_000) continue;
        void shrinkDataURL(file.dataURL, Number(optionsRef.current.imageMaxSide) || 1600, 120_000)
          .then((out) => {
            if (!out) return;
            a.addFiles([{ ...file, dataURL: out.dataURL, mimeType: out.mimeType }]);
            schedule();
          })
          .catch(() => undefined);
      }
    },
    [schedule],
  );

  const onChange = useCallback(
    (elements: readonly any[], appState: any, files: Record<string, any>) => {
      if (!editableRef.current) return;
      shrinkNewFiles(files);
      const sig = `${hashElementsVersion(elements as any)}|${appState.viewBackgroundColor ?? ""}`;
      if (sig === lastSig.current) return;
      lastSig.current = sig;
      schedule();
    },
    [schedule, shrinkNewFiles],
  );

  const onLinkOpen = useCallback((element: any, event: any) => {
    const link: string = element?.link || "";
    if (!link) return;
    event.preventDefault();
    // Sandboxed views cannot open windows; the host opens pages and web links for us.
    try {
      noteral.open(link);
    } catch (err) {
      console.warn("[excalidraw] open", err);
    }
  }, []);

  // ─── export actions ───
  const copySvg = useCallback(async () => {
    const a = apiRef.current;
    if (!a) return;
    const elements = selectionOrAll(a);
    if (!elements.length) return notify("Nothing to copy yet.");
    const svg = await exportToSvg({ elements, appState: { ...a.getAppState(), exportBackground: true, exportWithDarkMode: false }, files: a.getFiles(), exportPadding: 10 });
    let text = svg.outerHTML;
    if (text.length > 1_000_000) {
      const plain = await exportToSvg({ elements, appState: { ...a.getAppState(), exportBackground: true, exportWithDarkMode: false }, files: a.getFiles(), exportPadding: 10, skipInliningFonts: true });
      text = plain.outerHTML;
    }
    await copyText(text, "SVG");
  }, []);

  const copyPng = useCallback(async () => {
    const a = apiRef.current;
    if (!a) return;
    const elements = selectionOrAll(a);
    if (!elements.length) return notify("Nothing to copy yet.");
    try {
      const blob = await exportToBlob({
        elements,
        appState: { ...a.getAppState(), exportBackground: true, exportWithDarkMode: false, exportScale: 2 },
        files: a.getFiles(),
        mimeType: "image/png",
        exportPadding: 10,
      });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      notify("PNG copied to the clipboard.", "success");
    } catch {
      notify("Your system doesn't allow copying images from plugin views. Use Copy as SVG instead.", "error");
    }
  }, []);

  const copyJson = useCallback(async () => {
    const a = apiRef.current;
    if (!a) return;
    const text = serializeAsJSON(a.getSceneElements(), a.getAppState(), a.getFiles(), "local");
    await copyText(text, "Excalidraw JSON");
  }, []);

  const pasteJson = useCallback(async () => {
    const a = apiRef.current;
    if (!a) return;
    try {
      const text: string = await noteral.app.clipboard.readText({});
      const next = readScene(text);
      if (next.error || !next.scene.elements.length) return notify("The clipboard has no Excalidraw scene.", "error");
      const files = Object.values(next.scene.files || {});
      if (files.length) a.addFiles(files);
      a.updateScene({ elements: [...a.getSceneElementsIncludingDeleted(), ...next.scene.elements], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
      a.scrollToContent(next.scene.elements, { fitToContent: true, animate: true });
    } catch (err: any) {
      notify(`Could not read the clipboard: ${err?.message || err}`, "error");
    }
  }, []);

  const fit = useCallback(() => {
    const a = apiRef.current;
    if (a) a.scrollToContent(undefined, { fitToContent: true, animate: true });
  }, []);

  // ─── sketch resize handle ───
  const drag = useRef<{ y: number; h: number } | null>(null);
  // The block's frame only grows after we do, so a fast drag would leave it; while dragging,
  // reserve room below the handle to keep the pointer inside the frame.
  const [dragging, setDragging] = useState(false);
  const onHandleDown = useCallback((e: React.PointerEvent) => {
    drag.current = { y: e.clientY, h: heightRef.current };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDragging(true);
  }, []);
  const onHandleMove = useCallback((e: React.PointerEvent) => {
    if (!drag.current) return;
    setHeight(Math.max(180, Math.min(1600, Math.round(drag.current.h + e.clientY - drag.current.y))));
  }, []);
  const onHandleUp = useCallback(() => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    schedule(true);
  }, [schedule]);

  const initialData = useMemo(() => {
    const appState: Record<string, any> = { ...initial.scene.appState };
    if (appState.currentItemFontFamily == null && FONTS[options.font]) appState.currentItemFontFamily = FONTS[options.font];
    if (appState.gridModeEnabled == null) appState.gridModeEnabled = options.grid;
    appState.objectsSnapModeEnabled = options.snap;
    return { elements: initial.scene.elements, appState, files: initial.scene.files, scrollToContent: true };
  }, []);

  const status =
    save.kind === "too-large" ? (
      <span className="x-status is-error" title={`${kb(save.size)} of ${kb(save.limit)}`}>Too large to save</span>
    ) : save.kind === "error" ? (
      <span className="x-status is-error" title={save.message}>Not saved</span>
    ) : save.kind === "pending" ? (
      <span className="x-status">Saving…</span>
    ) : null;

  const canvas = (
    <Excalidraw
      excalidrawAPI={(a: any) => {
        apiRef.current = a;
        setApi(a);
      }}
      initialData={initialData as any}
      onChange={onChange as any}
      onLibraryChange={onLibraryChange as any}
      onLinkOpen={onLinkOpen as any}
      theme={theme}
      name={mode === "drawing" ? title : "Sketch"}
      viewModeEnabled={!editable}
      gridModeEnabled={undefined}
      autoFocus={mode === "drawing"}
      handleKeyboardGlobally={false}
      validateEmbeddable={() => false}
      UIOptions={{
        canvasActions: {
          export: false,
          saveAsImage: false,
          saveToActiveFile: false,
          loadScene: editable,
          clearCanvas: editable,
          changeViewBackgroundColor: editable,
          toggleTheme: null,
        },
        dockedSidebarBreakpoint: mode === "sketch" ? 100_000 : undefined,
      }}
      renderTopRightUI={() => status}
    >
      <MainMenu>
        {editable && <MainMenu.DefaultItems.LoadScene />}
        <MainMenu.Item onSelect={copySvg}>Copy as SVG</MainMenu.Item>
        <MainMenu.Item onSelect={copyPng}>Copy as PNG</MainMenu.Item>
        <MainMenu.Item onSelect={copyJson}>Copy as Excalidraw JSON</MainMenu.Item>
        {editable && <MainMenu.Item onSelect={pasteJson}>Paste Excalidraw JSON</MainMenu.Item>}
        <MainMenu.Item onSelect={fit}>Zoom to fit</MainMenu.Item>
        <MainMenu.Separator />
        <MainMenu.DefaultItems.CommandPalette />
        <MainMenu.DefaultItems.SearchMenu />
        <MainMenu.DefaultItems.Help />
        {editable && <MainMenu.DefaultItems.ClearCanvas />}
        {editable && <MainMenu.Separator />}
        {editable && <MainMenu.DefaultItems.ChangeCanvasBackground />}
      </MainMenu>
      {mode === "drawing" && options.welcome && (
        <WelcomeScreen>
          <WelcomeScreen.Hints.MenuHint />
          <WelcomeScreen.Hints.ToolbarHint />
          <WelcomeScreen.Hints.HelpHint />
          <WelcomeScreen.Center>
            <WelcomeScreen.Center.Heading>{title || "Untitled drawing"}</WelcomeScreen.Center.Heading>
            <WelcomeScreen.Center.Menu>
              {editable && <WelcomeScreen.Center.MenuItemLoadScene />}
              <WelcomeScreen.Center.MenuItemHelp />
            </WelcomeScreen.Center.Menu>
          </WelcomeScreen.Center>
        </WelcomeScreen>
      )}
    </Excalidraw>
  );

  if (mode === "drawing") return <div className="x-fill">{canvas}</div>;
  return (
    <>
    <div className="x-sketch">
      <div className="x-sketch-canvas" style={{ height }}>
        {canvas}
      </div>
      {editable && (
        <div className="x-handle" title="Drag to resize" onPointerDown={onHandleDown} onPointerMove={onHandleMove} onPointerUp={onHandleUp} onPointerCancel={onHandleUp}>
          <span />
        </div>
      )}
    </div>
    {dragging && <div className="x-drag-room" />}
    </>
  );
}

// ─── Embed (preview of a drawing page) ─────────────────────────────────────────────────

function Embed() {
  const options = useOptions();
  const theme = useAppTheme(options);
  const [pageId, setPageId] = useState<string | null>(() => (noteral.props?.data?.pageId as string) || null);
  const [title, setTitle] = useState<string>("");
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [scene, setScene] = useState<Scene | null>(null);
  const editable = noteral.props?.editable !== false;

  useEffect(
    () =>
      noteral.onProps((props: any) => {
        const id = props?.data?.pageId || null;
        setPageId((prev) => (prev === id ? prev : id));
      }),
    [],
  );

  const load = useCallback(async (id: string) => {
    try {
      const [node, page] = await Promise.all([noteral.app.nodes.getData({ pageId: id }), noteral.app.pages.get({ pageId: id }).catch(() => null)]);
      if (page) {
        setTitle(page.title || "Untitled drawing");
        if (page.deleted) return setError("This drawing is in the trash.");
      }
      if (!node || node.type !== DRAWING_TYPE) return setError("That page isn't an Excalidraw drawing.");
      const next = readScene(node.data);
      if (next.error) return setError(`The drawing could not be read: ${next.error}`);
      setError("");
      setScene(next.scene);
    } catch (err: any) {
      setError(String(err?.message || err).includes("not found") ? "The drawing was deleted." : `Could not load the drawing: ${err?.message || err}`);
    }
  }, []);

  useEffect(() => {
    if (!pageId) return;
    void load(pageId);
    return noteral.onMessage((m: any) => {
      if (m.name !== "scene:saved" || m.payload?.pageId !== pageId) return;
      if (typeof m.payload.z === "string") {
        try {
          setScene(realize(unpack<Scene>(m.payload.z), false));
          return;
        } catch {
          /* fall through to a reload */
        }
      }
      void load(pageId);
    });
  }, [pageId, load]);

  useEffect(
    () =>
      noteral.on("pages:changed", () => {
        if (pageId) void load(pageId);
      }),
    [pageId, load],
  );

  useEffect(() => {
    if (!scene) return;
    let alive = true;
    const elements = scene.elements.filter((el: any) => !el.isDeleted);
    if (!elements.length) {
      setSvg("");
      return;
    }
    exportToSvg({
      elements,
      appState: { ...scene.appState, exportBackground: true, exportWithDarkMode: theme === "dark" },
      files: scene.files as any,
      exportPadding: 16,
    })
      .then((el: SVGSVGElement) => {
        if (!alive) return;
        setSvg(el.outerHTML);
      })
      .catch((err: any) => alive && setError(`Could not render the drawing: ${err?.message || err}`));
    return () => {
      alive = false;
    };
  }, [scene, theme]);

  const choose = useCallback(async () => {
    try {
      const pages: any[] = await noteral.app.pages.list({ limit: 2000 });
      const drawings = pages.filter((p) => p.kind === "custom" && p.nodeType === DRAWING_TYPE && !p.deleted);
      if (!drawings.length) return notify("There are no drawings yet. Choose New drawing.");
      const id = await noteral.app.ui.pick({ title: "Embed a drawing", items: drawings.map((p) => ({ id: p.id, label: p.title || "Untitled drawing" })) });
      if (id) {
        noteral.setData({ pageId: id });
        setPageId(id);
      }
    } catch (err: any) {
      notify(`Could not list drawings: ${err?.message || err}`, "error");
    }
  }, []);

  const create = useCallback(async () => {
    try {
      const made = await noteral.app.nodes.create({ type: DRAWING_TYPE, title: "Untitled drawing", open: false });
      noteral.setData({ pageId: made.pageId });
      setPageId(made.pageId);
      noteral.open(made.pageId);
    } catch (err: any) {
      notify(`Could not create a drawing: ${err?.message || err}`, "error");
    }
  }, []);

  const open = useCallback(() => pageId && noteral.open(pageId), [pageId]);

  if (!pageId) {
    return (
      <div className="x-embed is-empty">
        <div className="x-empty">
          <strong>Excalidraw drawing</strong>
          <span>Show a drawing from this workspace here. It updates as the drawing changes.</span>
          {editable && (
            <div className="x-actions">
              <button className="n-btn" onClick={choose}>Choose drawing…</button>
              <button className="n-btn" onClick={create}>New drawing</button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="x-embed">
      <div className="x-embed-bar">
        <button className="x-embed-title" onClick={open} title="Open the drawing">{title || "Drawing"}</button>
        <div className="x-actions">
          {editable && (
            <button className="x-link" onClick={choose}>Change</button>
          )}
          <button className="x-link" onClick={open}>Open</button>
        </div>
      </div>
      {error ? (
        <div className="x-error">{error}</div>
      ) : svg ? (
        <div className="x-svg" onDoubleClick={open} dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <div className="x-blank" onDoubleClick={open}>{scene ? "This drawing is empty. Double-click to open it." : "Loading…"}</div>
      )}
    </div>
  );
}

function App() {
  if (MODE === "embed") return <Embed />;
  return <Editor mode={MODE} />;
}

document.documentElement.dataset.xmode = MODE;
createRoot(document.getElementById("root")!).render(<App />);
