import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ExtractionError } from '../src/errors';
import { prepareImage, sniffMime } from '../src/image';
import { dHash, hammingDistance, PHASH_MAX_DISTANCE } from '../src/phash';
import { fixtureBytes } from './helpers';

async function solid(w: number, h: number, format: 'jpeg' | 'png' | 'webp' = 'jpeg'): Promise<Uint8Array> {
  const img = sharp({ create: { width: w, height: h, channels: 3, background: '#aaaaaa' } });
  const buf = await (format === 'jpeg' ? img.jpeg() : format === 'png' ? img.png() : img.webp()).toBuffer();
  return new Uint8Array(buf);
}

describe('sniffMime', () => {
  it('detects formats from magic bytes', async () => {
    expect(sniffMime(await solid(20, 20, 'jpeg'))).toBe('image/jpeg');
    expect(sniffMime(await solid(20, 20, 'png'))).toBe('image/png');
    expect(sniffMime(await solid(20, 20, 'webp'))).toBe('image/webp');
    expect(sniffMime(new TextEncoder().encode('%PDF-1.7\n%âãÏÓ\n1 0 obj'))).toBe('application/pdf');
  });
  it('detects HEIC / AVIF containers by ftyp brand', () => {
    const ftyp = (brand: string) => {
      const b = new Uint8Array(24);
      b.set([0, 0, 0, 24], 0);
      b.set(new TextEncoder().encode('ftyp' + brand), 4);
      return b;
    };
    expect(sniffMime(ftyp('heic'))).toBe('image/heic');
    expect(sniffMime(ftyp('mif1'))).toBe('image/heic');
    expect(sniffMime(ftyp('avif'))).toBe('image/avif');
  });
  it('rejects unknown bytes and does not trust a claimed MIME', () => {
    expect(sniffMime(new TextEncoder().encode('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(sniffMime(new Uint8Array(4))).toBeNull();
  });
});

describe('prepareImage', () => {
  it('returns a small upright JPEG untouched (idempotent)', async () => {
    const jpg = await solid(800, 600);
    const out = await prepareImage(jpg);
    expect(out.transformed).toBe(false);
    expect(out.bytes).toBe(jpg);
    expect(out.mediaType).toBe('image/jpeg');
  });
  it('downscales large images to max 2000 px and re-encodes as JPEG', async () => {
    const out = await prepareImage(await solid(4000, 3000, 'png'));
    expect(out.transformed).toBe(true);
    expect(out.mediaType).toBe('image/jpeg');
    expect(Math.max(out.width, out.height)).toBe(2000);
    expect(out.height).toBe(1500);
    expect(sniffMime(out.bytes)).toBe('image/jpeg');
  });
  it('is stable on a second pass', async () => {
    const first = await prepareImage(await solid(3000, 2000));
    const second = await prepareImage(first.bytes);
    expect(second.transformed).toBe(false);
  });
  it('applies EXIF orientation when re-encoding', async () => {
    const rotated = new Uint8Array(await sharp(await solid(1200, 600)).withMetadata({ orientation: 6 }).jpeg().toBuffer());
    const out = await prepareImage(rotated);
    expect(out.transformed).toBe(true);
    expect(out.width).toBe(600);
    expect(out.height).toBe(1200);
  });
  it('rejects non-images and PDFs with a content-failure code', async () => {
    await expect(prepareImage(new TextEncoder().encode('hello world, definitely not an image'))).rejects.toMatchObject({ code: 'unsupported_file' });
    await expect(prepareImage(new TextEncoder().encode('%PDF-1.7 something something'))).rejects.toBeInstanceOf(ExtractionError);
  });
  it('rejects a corrupt HEIC without crashing', async () => {
    const bad = new Uint8Array(64);
    bad.set(new TextEncoder().encode('ftypheic'), 4);
    await expect(prepareImage(bad)).rejects.toMatchObject({ code: 'unsupported_file' });
  });
});

describe('dHash', () => {
  it('is a 16-hex-char hash and deterministic', async () => {
    const bytes = fixtureBytes('cafe-bill.jpg');
    const a = await dHash(bytes);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(await dHash(bytes)).toBe(a);
  });
  it('survives a resize + recompression (re-exported duplicate)', async () => {
    const bytes = fixtureBytes('cafe-bill.jpg');
    const small = new Uint8Array(await sharp(bytes).resize({ width: 400 }).jpeg({ quality: 60 }).toBuffer());
    expect(hammingDistance(await dHash(bytes), await dHash(small))).toBeLessThanOrEqual(PHASH_MAX_DISTANCE);
  });
  it('survives a slight rotation and dimming (re-photographed duplicate)', async () => {
    const bytes = fixtureBytes('cafe-bill.jpg');
    const photo = new Uint8Array(
      await sharp(bytes).resize({ width: 520 }).rotate(2, { background: '#c9c6bf' }).modulate({ brightness: 0.9 }).jpeg({ quality: 70 }).toBuffer(),
    );
    expect(hammingDistance(await dHash(bytes), await dHash(photo))).toBeLessThanOrEqual(PHASH_MAX_DISTANCE);
  });
  it('separates receipts with different layouts (same-layout receipts may collide: flag-only by design)', async () => {
    const d = hammingDistance(await dHash(fixtureBytes('cafe-bill.jpg')), await dHash(fixtureBytes('pizza-order.jpg')));
    expect(d).toBeGreaterThan(PHASH_MAX_DISTANCE);
  });
  it('hammingDistance counts differing bits and validates input', () => {
    expect(hammingDistance('0000000000000000', '0000000000000000')).toBe(0);
    expect(hammingDistance('0000000000000000', 'ffffffffffffffff')).toBe(64);
    expect(hammingDistance('0000000000000001', '0000000000000003')).toBe(1);
    expect(() => hammingDistance('xyz', '0000000000000000')).toThrow();
  });
});
