/**
 * 64-bit difference hash (dHash): grayscale, resize to 9x8, compare each pixel
 * with its right neighbour -> 8 rows x 8 bits. Hand-rolled on sharp instead of
 * a stale npm package (research 08 §2 rank 7). Matches are FLAGS, not rejects:
 * receipts from the same merchant share a layout, so tune the threshold on
 * real receipts. KNOWN LIMIT: 64 bits at 9x8 only see coarse layout, so two different
 * receipts with the same structure (same header, N items, same footer) can land within
 * the threshold. That is why a match is only a WARN for a human, never a rejection.
 */
import sharp from 'sharp';

/**
 * Neighbouring pixels closer than this (0-255 grey levels) count as equal. Receipts are
 * mostly flat paper, where plain dHash flips bits on JPEG noise; the dead zone keeps
 * flat regions stable under resize / recompression.
 */
export const DHASH_DEAD_ZONE = 1;

/** Hamming distance at or below which two photos are considered "the same receipt". */
export const PHASH_MAX_DISTANCE = 6;

export async function dHash(imageBytes: Uint8Array): Promise<string> {
  const { data } = await sharp(imageBytes, { failOn: 'error' })
    .rotate()
    .flatten({ background: '#ffffff' })
    .grayscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (data.length < 72) throw new Error('dHash: unexpected raw buffer size');
  let bits = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const left = data[y * 9 + x] as number;
      const right = data[y * 9 + x + 1] as number;
      bits = (bits << 1n) | (left - right > DHASH_DEAD_ZONE ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, '0');
}

/** Number of differing bits between two 64-bit hex hashes. */
export function hammingDistance(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/.test(a) || !/^[0-9a-f]{16}$/.test(b)) {
    throw new Error('hammingDistance: expected two 16-char hex hashes');
  }
  let x = BigInt('0x' + a) ^ BigInt('0x' + b);
  let count = 0;
  while (x > 0n) {
    count += Number(x & 1n);
    x >>= 1n;
  }
  return count;
}
