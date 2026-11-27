// Replaces Excalidraw's font-subsetting chunk (1.8 MB of HarfBuzz/WOFF2 WebAssembly).
// Exports embed whole fonts instead of subsets: a little larger, but no WebAssembly.
function toDataURL(buffer) {
  const bytes = new Uint8Array(buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return "data:font/woff2;base64," + btoa(text);
}
export const Commands = { Subset: "SUBSET" };
export async function toBase64(buffer) {
  return toDataURL(buffer);
}
export async function subsetToBase64(buffer) {
  return toDataURL(buffer);
}
export async function subsetToBinary(buffer) {
  return buffer;
}
