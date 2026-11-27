// Shrinks big pasted or inserted images so drawings stay under Noteral's data limits.
// Excalidraw stores images as data URLs inside the scene; a single photo can be several MB.

const SHRINKABLE = /^data:image\/(png|jpeg|jpg|webp|bmp)/i;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not read the image."));
    img.src = src;
  });
}

/**
 * Re-encodes an image data URL as WebP (or JPEG where WebP encoding is missing) no larger than
 * `maxSide` px, when that makes it smaller. Returns null when there is nothing to gain.
 */
export async function shrinkDataURL(dataURL: string, maxSide: number, minBytes: number): Promise<{ dataURL: string; mimeType: string } | null> {
  if (!SHRINKABLE.test(dataURL) || dataURL.length < minBytes) return null;
  const img = await loadImage(dataURL);
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, width, height);
  let out = canvas.toDataURL("image/webp", 0.82);
  let mimeType = "image/webp";
  if (!out.startsWith("data:image/webp")) {
    // PNGs with transparency would get a black background as JPEG, so keep those as PNG.
    if (/^data:image\/png/i.test(dataURL)) {
      out = canvas.toDataURL("image/png");
      mimeType = "image/png";
    } else {
      out = canvas.toDataURL("image/jpeg", 0.85);
      mimeType = "image/jpeg";
    }
  }
  return out.length < dataURL.length * 0.9 ? { dataURL: out, mimeType } : null;
}
