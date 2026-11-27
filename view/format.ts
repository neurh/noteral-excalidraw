// How a drawing is stored in Noteral.
//
// Node and block data is JSON with a hard size cap (1 MB for pages, 200 KB for blocks), so the
// scene is stored as base64(deflate(JSON)). Scene JSON shrinks about 8-15x this way. Images
// are already compressed, so they shrink less.
//
// Stored shape: { v: 1, z: "<base64>", n: <element count>, h?: <block height> }
//
// Plain scenes are read too, so other plugins, the assistant or a script can write a
// drawing with nodes.setData and no compression step:
//   { elements: [...], appState?: {...}, files?: {...} }  (an .excalidraw file)
//   { elements: [{ type: "rectangle", x: 0, y: 0, label: { text: "Hi" } }] }  (element skeletons)

import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";

export interface Scene {
  elements: any[];
  appState: Record<string, any>;
  files: Record<string, any>;
}

export interface Stored {
  v: 1;
  z: string;
  n: number;
  h?: number;
  [key: string]: unknown;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + step) as unknown as number[]);
  }
  return btoa(out);
}

export function base64ToBytes(text: string): Uint8Array {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Deflate + base64 a JSON-able value. */
export function pack(value: unknown): string {
  return bytesToBase64(deflateSync(strToU8(JSON.stringify(value)), { level: 9 }));
}

export function unpack<T = unknown>(text: string): T {
  return JSON.parse(strFromU8(inflateSync(base64ToBytes(text)))) as T;
}

/** Scene app state we keep. Everything else (zoom, selection, open menus) is per session. */
const KEPT_APP_STATE = [
  "viewBackgroundColor",
  "gridSize",
  "gridStep",
  "gridModeEnabled",
  "currentItemFontFamily",
  "currentItemStrokeColor",
  "currentItemBackgroundColor",
  "currentItemFillStyle",
  "currentItemStrokeWidth",
  "currentItemRoughness",
  "currentItemRoundness",
  "currentItemFontSize",
  "currentItemTextAlign",
  "currentItemArrowType",
  "currentItemStartArrowhead",
  "currentItemEndArrowhead",
  "name",
];

/** Makes a compact scene: no deleted elements, and only the files that are still used. */
export function compactScene(elements: readonly any[], appState: Record<string, any>, files: Record<string, any>): Scene {
  const live = elements.filter((el) => !el.isDeleted);
  const used: Record<string, any> = {};
  for (const el of live) {
    if (el.type === "image" && el.fileId && files[el.fileId]) {
      const f = files[el.fileId];
      used[el.fileId] = { id: f.id, mimeType: f.mimeType, dataURL: f.dataURL, created: f.created };
    }
  }
  const kept: Record<string, any> = {};
  for (const key of KEPT_APP_STATE) if (appState[key] !== undefined) kept[key] = appState[key];
  return { elements: live, appState: kept, files: used };
}

export function encodeScene(scene: Scene, extra?: Record<string, unknown>): Stored {
  return { v: 1, z: pack(scene), n: scene.elements.length, ...(extra || {}) };
}

/** True for an element that is a skeleton (made by hand or a script), not a full element. */
function isSkeleton(el: any): boolean {
  return !el || typeof el !== "object" || typeof el.id !== "string" || typeof el.version !== "number" || typeof el.seed !== "number";
}

export interface Decoded {
  scene: Scene;
  /** The elements need convertToExcalidrawElements first. */
  skeleton: boolean;
  /** The stored `z`, used to spot our own saves when they come back. */
  z: string | null;
}

export function decodeData(data: unknown): Decoded {
  const empty: Decoded = { scene: { elements: [], appState: {}, files: {} }, skeleton: false, z: null };
  let value: any = data;
  if (value == null) return empty;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return empty;
    }
  }
  if (typeof value !== "object") return empty;
  if (typeof value.z === "string") {
    const scene = unpack<Scene>(value.z);
    return { scene: normalize(scene), skeleton: false, z: value.z };
  }
  // A plain scene (an .excalidraw file, or element skeletons). Some writers nest it under "scene".
  const source = Array.isArray(value.elements) ? value : value.scene && Array.isArray(value.scene.elements) ? value.scene : null;
  if (!source) return empty;
  const scene = normalize(source);
  return { scene, skeleton: scene.elements.some(isSkeleton), z: null };
}

function normalize(value: any): Scene {
  return {
    elements: Array.isArray(value.elements) ? value.elements : [],
    appState: value.appState && typeof value.appState === "object" ? value.appState : {},
    files: value.files && typeof value.files === "object" ? value.files : {},
  };
}

export function blockHeight(data: unknown): number | null {
  const h = data && typeof data === "object" ? (data as any).h : null;
  return typeof h === "number" && h >= 160 && h <= 2000 ? h : null;
}

/** Size of the value as Noteral will measure it (JSON text length). */
export function jsonSize(value: unknown): number {
  return JSON.stringify(value).length;
}
