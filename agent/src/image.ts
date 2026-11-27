/**
 * Image ingestion: sniff the real type from magic bytes (never trust the
 * client-supplied MIME), convert HEIC/HEIF -> JPEG with the pure-JS
 * `heic-convert` (prebuilt sharp has no HEIC decoder), auto-orient and
 * downscale large photos with sharp (max 2000 px, JPEG q85) before they go to
 * a vision model.
 */
import sharp, { type Metadata } from 'sharp';
import heicConvert from 'heic-convert';
import { ExtractionError } from './errors';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 2000;
export const JPEG_QUALITY = 85;

export type SniffedType =
  | 'image/jpeg'
  | 'image/png'
  | 'image/gif'
  | 'image/webp'
  | 'image/avif'
  | 'image/tiff'
  | 'image/heic'
  | 'application/pdf';

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let s = '';
  for (let i = start; i < Math.min(end, bytes.length); i++) s += String.fromCharCode(bytes[i] as number);
  return s;
}

/** Detect file type from magic bytes. Returns null for anything we do not accept. */
export function sniffMime(bytes: Uint8Array): SniffedType | null {
  if (bytes.length < 12) return null;
  const b0 = bytes[0] as number;
  const b1 = bytes[1] as number;
  const b2 = bytes[2] as number;
  const b3 = bytes[3] as number;
  if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff) return 'image/jpeg';
  if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47) return 'image/png';
  if (ascii(bytes, 0, 4) === 'GIF8') return 'image/gif';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(bytes, 0, 5) === '%PDF-') return 'application/pdf';
  if ((b0 === 0x49 && b1 === 0x49 && b2 === 0x2a && b3 === 0) || (b0 === 0x4d && b1 === 0x4d && b2 === 0 && b3 === 0x2a)) {
    return 'image/tiff';
  }
  if (ascii(bytes, 4, 8) === 'ftyp') {
    const brand = ascii(bytes, 8, 12);
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (HEIC_BRANDS.has(brand)) return 'image/heic';
  }
  return null;
}

export interface PreparedImage {
  bytes: Uint8Array;
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  width: number;
  height: number;
  /** true when the bytes were changed (HEIC conversion, resize, re-encode). */
  transformed: boolean;
  originalType: SniffedType;
}

function toU8(buf: Buffer): Uint8Array {
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/**
 * Make an uploaded photo safe and small for Claude vision. Idempotent: an image
 * that is already a upright JPEG/PNG/WebP within limits is returned untouched.
 */
export async function prepareImage(input: Uint8Array): Promise<PreparedImage> {
  if (input.byteLength > MAX_UPLOAD_BYTES) {
    throw new ExtractionError('too_large', `image is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`);
  }
  const type = sniffMime(input);
  if (!type || type === 'application/pdf') {
    throw new ExtractionError('unsupported_file', 'not a supported image (expected JPEG, PNG, WebP, GIF, HEIC, AVIF or TIFF)');
  }

  let working: Uint8Array = input;
  let transformed = false;
  if (type === 'image/heic') {
    try {
      const out = await heicConvert({ buffer: Buffer.from(input), format: 'JPEG', quality: 0.92 });
      working = new Uint8Array(out);
      transformed = true;
    } catch (cause) {
      throw new ExtractionError('unsupported_file', 'could not decode HEIC/HEIF image', { cause });
    }
  }

  let meta: Metadata;
  try {
    meta = await sharp(working, { failOn: 'error' }).metadata();
  } catch (cause) {
    throw new ExtractionError('unsupported_file', 'could not decode image', { cause });
  }
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (!width || !height) throw new ExtractionError('unsupported_file', 'image has no dimensions');

  const effectiveType: SniffedType = type === 'image/heic' ? 'image/jpeg' : type;
  const directlySupported = effectiveType === 'image/jpeg' || effectiveType === 'image/png' || effectiveType === 'image/webp';
  const oriented = !meta.orientation || meta.orientation === 1;
  const small = Math.max(width, height) <= MAX_IMAGE_DIMENSION && working.byteLength <= 4 * 1024 * 1024;

  if (directlySupported && oriented && small && !transformed) {
    return {
      bytes: working,
      mediaType: effectiveType as PreparedImage['mediaType'],
      width,
      height,
      transformed: false,
      originalType: type,
    };
  }

  try {
    const { data, info } = await sharp(working, { failOn: 'error' })
      .rotate()
      .resize({ width: MAX_IMAGE_DIMENSION, height: MAX_IMAGE_DIMENSION, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer({ resolveWithObject: true });
    return {
      bytes: toU8(data),
      mediaType: 'image/jpeg',
      width: info.width,
      height: info.height,
      transformed: true,
      originalType: type,
    };
  } catch (cause) {
    throw new ExtractionError('unsupported_file', 'could not re-encode image', { cause });
  }
}
