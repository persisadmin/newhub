/**
 * Minimal PNG crop in pure JavaScript.
 *
 * The rate-schedule images are PNGs that need to be sliced into strips before
 * a vision model can read them. `sharp` does this well but its ESM entry uses
 * import attributes ("with { type: \"json\" }"), which Node 18 cannot parse —
 * and the deployed Node version is not something this feature should depend on.
 *
 * So the slice is done here with pngjs (pure CommonJS):
 *   decode  ->  copy a horizontal band  ->  encode
 *
 * That is all this feature needs. No resizing, no colour work: the strips are
 * upscaled by simply repeating each pixel, which is enough to make the digits
 * legible to the vision model.
 */
import { PNG } from "pngjs";

export interface DecompressedImage {
  width: number;
  height: number;
  data: Buffer;
}

/** Decode a PNG buffer. */
export function decodePng(buf: Buffer): DecompressedImage {
  const png = PNG.sync.read(buf);
  return { width: png.width, height: png.height, data: png.data };
}

/**
 * Crop a horizontal band out of a decoded image and encode it as a PNG.
 *
 * `scale` repeats every pixel `scale` times in both directions — a cheap
 * nearest-neighbour upscale. At scale 2 the ~700 px wide schedules become
 * ~1400 px wide, which is the range the vision model reads reliably.
 */
export function cropBand(
  img: DecompressedImage,
  top: number,
  height: number,
  scale = 2
): Buffer {
  const h = Math.min(height, img.height - top);
  if (h <= 0) throw new Error("cropBand: empty band");

  const outW = img.width * scale;
  const outH = h * scale;
  const out = new PNG({ width: outW, height: outH });

  for (let y = 0; y < h; y++) {
    const srcRow = (top + y) * img.width * 4;
    for (let x = 0; x < img.width; x++) {
      const si = srcRow + x * 4;
      const r = img.data[si];
      const g = img.data[si + 1];
      const b = img.data[si + 2];
      const a = img.data[si + 3];
      // Fill the scale x scale block this source pixel maps to.
      for (let dy = 0; dy < scale; dy++) {
        const dstRow = ((y * scale + dy) * outW + x * scale) * 4;
        for (let dx = 0; dx < scale; dx++) {
          const di = dstRow + dx * 4;
          out.data[di] = r;
          out.data[di + 1] = g;
          out.data[di + 2] = b;
          out.data[di + 3] = a;
        }
      }
    }
  }
  return PNG.sync.write(out);
}

/**
 * True when a band is (almost) entirely white.
 *
 * The schedules have large blank areas (and the tail of a tall image is often
 * padding). Decoding the pixels we already have is far cheaper than paying for
 * a vision call on a blank strip.
 */
export function isBlankBand(img: DecompressedImage, top: number, height: number): boolean {
  const h = Math.min(height, img.height - top);
  if (h <= 0) return true;
  let light = 0;
  let total = 0;
  // Sample every 7th pixel — enough to detect a blank band without walking
  // millions of pixels.
  for (let y = 0; y < h; y += 1) {
    const row = (top + y) * img.width * 4;
    for (let x = 0; x < img.width; x += 7) {
      const i = row + x * 4;
      // Treat a pixel as "light" when all channels are near white.
      if (img.data[i] > 245 && img.data[i + 1] > 245 && img.data[i + 2] > 245) light++;
      total++;
    }
  }
  return total > 0 && light / total > 0.995;
}
