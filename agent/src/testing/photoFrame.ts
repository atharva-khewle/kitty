/**
 * Test / demo helper: put a rendered receipt on a bigger "desk" canvas, shifted and slightly tilted, like a photo
 * taken from a different angle. Used by scripts/make-fixtures.ts so that receipts rendered from the same template do
 * not land within the perceptual-hash threshold of each other (the 64-bit dHash only sees coarse layout).
 */
import sharp from 'sharp';

export interface PhotoFrame {
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  /** degrees, positive = clockwise */
  tilt: number;
}

/** Same grey as the desk in make-fixtures.ts. */
export const DESK_COLOR = '#c9c6bf';

export async function frameReceipt(jpeg: Uint8Array, f: PhotoFrame): Promise<Buffer> {
  const rotated = await sharp(jpeg).rotate(f.tilt, { background: DESK_COLOR }).toBuffer({ resolveWithObject: true });
  const width = rotated.info.width + f.padLeft + f.padRight;
  const height = rotated.info.height + f.padTop + f.padBottom;
  return sharp({ create: { width, height, channels: 3, background: DESK_COLOR } })
    .composite([{ input: rotated.data, left: f.padLeft, top: f.padTop }])
    .jpeg({ quality: 90 })
    .toBuffer();
}
