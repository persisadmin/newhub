/**
 * Cheap content test for a rendered crop, used to skip blank tiles before
 * spending a vision call on them.
 *
 * Works on the PNG buffer without decoding the full image: a PNG of a blank
 * page compresses to a few kilobytes at 300 DPI, while any real linework grows
 * it by an order of magnitude. That proxy is enough to catch the empty corner
 * crops that a 2x2 tiling of a small drawing produces.
 */
export function cropIsBlank(png: Buffer, opts: { minBytes?: number } = {}): boolean {
  const minBytes = opts.minBytes ?? 6 * 1024;
  if (png.length < minBytes) return true;

  // Secondary check: decode the IHDR dimensions and compare pixel count with
  // bytes-per-pixel. A 1200x1000 crop at <0.02 bytes/px is essentially empty.
  try {
    if (png.length < 33) return true;
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    const px = width * height;
    if (px > 0 && png.length / px < 0.02) return true;
  } catch {
    /* keep the byte-size verdict */
  }
  return false;
}
