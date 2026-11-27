import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { checkProvenance, isC2paNativeAvailable, isManifestValidated, scanForC2pa } from '../src/provenance';
import { buildSyntheticJumbf, injectSyntheticC2pa } from '../src/testing/syntheticC2pa';
import { fixtureBytes } from './helpers';

const plainJpeg = async (): Promise<Uint8Array> =>
  new Uint8Array(await sharp({ create: { width: 64, height: 64, channels: 3, background: '#fff' } }).jpeg().toBuffer());

const AI = { generator: 'SYNTHETIC-TEST ChatGPT-style image generator', aiGenerated: true };
const EDITOR = { generator: 'SYNTHETIC-TEST Adobe Photoshop-like editor', aiGenerated: false };

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** Insert a PNG chunk before IEND. */
function pngWithChunk(png: Uint8Array, type: string, data: Uint8Array): Uint8Array {
  const iend = png.length - 12;
  const typeAndData = new Uint8Array(4 + data.length);
  typeAndData.set(new TextEncoder().encode(type), 0);
  typeAndData.set(data, 4);
  const chunk = new Uint8Array(12 + data.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, data.length);
  chunk.set(typeAndData, 4);
  dv.setUint32(8 + data.length, crc32(typeAndData));
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, iend), 0);
  out.set(chunk, iend);
  out.set(png.subarray(iend), iend + chunk.length);
  return out;
}

describe('C2PA byte scan (SYNTHETIC markers; signatures are never validated here)', () => {
  it('detects a JUMBF manifest in a JPEG APP11 segment and extracts generator + AI source type', async () => {
    const jpeg = injectSyntheticC2pa(await plainJpeg(), AI);
    const scan = scanForC2pa(jpeg);
    expect(scan.present).toBe(true);
    expect(scan.generator).toBe(AI.generator);
    expect(scan.aiSourceType).toBe('trainedAlgorithmicMedia');
  });

  it('checkProvenance reports AI-generated with validated:false and the caveat', async () => {
    const p = await checkProvenance(injectSyntheticC2pa(await plainJpeg(), AI), 'image/jpeg');
    expect(p.c2pa).toMatchObject({ present: true, aiGenerated: true, validated: false, method: 'byte-scan', generator: AI.generator });
    expect(p.c2pa.note).toBe('manifest detected, signature not validated');
    expect(p.container).toBe('jpeg');
  });

  it('works on the generated fixture file', async () => {
    const p = await checkProvenance(fixtureBytes('cafe-bill-synthetic-c2pa-ai.jpg'), 'image/jpeg');
    expect(p.c2pa.present).toBe(true);
    expect(p.c2pa.aiGenerated).toBe(true);
  });

  it('a manifest from an editing tool is present but not AI-generated', async () => {
    const p = await checkProvenance(injectSyntheticC2pa(await plainJpeg(), EDITOR), 'image/jpeg');
    expect(p.c2pa).toMatchObject({ present: true, aiGenerated: false, generator: EDITOR.generator });
  });

  it('finds no manifest in an ordinary JPEG (absence proves nothing, and is never a pass signal)', async () => {
    const p = await checkProvenance(await plainJpeg(), 'image/jpeg');
    expect(p.c2pa).toEqual({ present: false, aiGenerated: false, validated: false });
  });

  it('detects a manifest in a PNG caBX chunk', async () => {
    const png = new Uint8Array(await sharp({ create: { width: 32, height: 32, channels: 3, background: '#fff' } }).png().toBuffer());
    const marked = pngWithChunk(png, 'caBX', buildSyntheticJumbf(AI));
    const p = await checkProvenance(marked, 'image/png');
    expect(p.c2pa).toMatchObject({ present: true, aiGenerated: true, generator: AI.generator });
    expect(p.container).toBe('png');
    expect((await checkProvenance(png, 'image/png')).c2pa.present).toBe(false);
  });

  it('falls back to a whole-file scan for other containers and reads JSON-style generators', async () => {
    const body = new TextEncoder().encode('....jumb....jumd c2pa ....{"claim_generator":"DALL-E 3 via OpenAI"}....');
    const fakeWebp = new Uint8Array(12 + body.length);
    fakeWebp.set(new TextEncoder().encode('RIFF'), 0);
    fakeWebp.set(new TextEncoder().encode('WEBP'), 8);
    fakeWebp.set(body, 12);
    const p = await checkProvenance(fakeWebp, 'image/webp');
    expect(p.c2pa).toMatchObject({ present: true, aiGenerated: true, generator: 'DALL-E 3 via OpenAI' });
  });

  it('does not false-positive on a file that merely contains "c2pa" text without a JUMBF box', async () => {
    const jpeg = await plainJpeg();
    const withText = new Uint8Array(jpeg.length + 8);
    withText.set(jpeg, 0);
    withText.set(new TextEncoder().encode('c2pa....'), jpeg.length);
    expect(scanForC2pa(withText).present).toBe(false);
  });

  it('flags an IPTC AI digital-source-type marker outside C2PA', async () => {
    const jpeg = await plainJpeg();
    const xmp = new TextEncoder().encode('<x:xmpmeta><Iptc4xmpExt:DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia</Iptc4xmpExt:DigitalSourceType></x:xmpmeta>');
    const out = new Uint8Array(jpeg.length + xmp.length);
    out.set(jpeg, 0);
    out.set(xmp, jpeg.length);
    const p = await checkProvenance(out, 'image/jpeg');
    expect(p.aiMetadataMarker).toMatch(/trainedAlgorithmicMedia/);
  });

  it('survives the loader for @contentauth/c2pa-node being absent or unusable', async () => {
    // Whatever the environment, the call must resolve (native path or fallback) rather than throw.
    await expect(checkProvenance(injectSyntheticC2pa(await plainJpeg(), AI), 'image/jpeg')).resolves.toBeDefined();
  });
});

describe('EXIF', () => {
  it('reads camera make / model / software / date from a JPEG', async () => {
    const jpeg = new Uint8Array(
      await sharp({ create: { width: 64, height: 64, channels: 3, background: '#fff' } })
        .withExif({ IFD0: { Make: 'Apple', Model: 'iPhone 15', Software: 'Adobe Photoshop 25.1' }, IFD2: { DateTimeOriginal: '2026:11:26 19:42:10' } } as never)
        .jpeg()
        .toBuffer(),
    );
    const p = await checkProvenance(jpeg, 'image/jpeg');
    expect(p.exif).toMatchObject({ present: true, make: 'Apple', model: 'iPhone 15', software: 'Adobe Photoshop 25.1' });
    expect(p.exif.dateTime).toMatch(/2026-11-26/);
  });
  it('reports no EXIF for a metadata-free image', async () => {
    expect((await checkProvenance(await plainJpeg(), 'image/jpeg')).exif).toEqual({ present: false });
  });
  it('reads the Producer of a PDF as software', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<< /Producer (Canva) /Creator (Canva) >>\nendobj\n%%EOF');
    const p = await checkProvenance(pdf, 'application/pdf');
    expect(p).toMatchObject({ container: 'pdf', exif: { present: true, software: 'Canva' }, c2pa: { present: false } });
  });
  it('sanitises metadata strings', async () => {
    const jpeg = new Uint8Array(
      await sharp({ create: { width: 16, height: 16, channels: 3, background: '#fff' } })
        .withExif({ IFD0: { Software: 'Evil‮ Editor ' + 'x'.repeat(300) } } as never)
        .jpeg()
        .toBuffer(),
    );
    const p = await checkProvenance(jpeg, 'image/jpeg');
    expect((p.exif.software ?? '').length).toBeLessThanOrEqual(80);
    expect(p.exif.software).not.toMatch(/‮/);
  });
});

const native = await isC2paNativeAvailable();

describe.skipIf(!native)('native @contentauth/c2pa-node path (REAL signed manifest, SYNTHETIC generator and throwaway test CA)', () => {
  const SIGNED = 'cafe-bill-c2pa-signed-synthetic.jpg';

  it('reads the manifest, validates the claim signature and reports the AI-generated claim', async () => {
    const p = await checkProvenance(fixtureBytes(SIGNED), 'image/jpeg');
    expect(p.c2pa).toMatchObject({
      present: true,
      aiGenerated: true,
      validated: true,
      method: 'c2pa-node',
      generator: 'SYNTHETIC-TEST GPT-image-like generator',
      signer: 'SYNTHETIC TEST ONLY',
    });
    expect(p.c2pa.note).toBe('content credentials validated (signer trust list not checked)');
  });

  it('still detects the manifest, but says validated:false, after the image bytes are tampered with', async () => {
    const tampered = new Uint8Array(fixtureBytes(SIGNED));
    // Flip a byte inside the entropy-coded image data (well after the metadata, before EOI).
    const i = tampered.length - 2000;
    tampered[i] = (tampered[i] as number) ^ 0xff;
    const p = await checkProvenance(tampered, 'image/jpeg');
    expect(p.c2pa.present).toBe(true);
    expect(p.c2pa.aiGenerated).toBe(true);
    expect(p.c2pa.validated).toBe(false);
    expect(p.c2pa.note).toBe('manifest detected, signature not validated');
  });

  it('returns no manifest for an ordinary JPEG', async () => {
    const p = await checkProvenance(await plainJpeg(), 'image/jpeg');
    expect(p.c2pa.present).toBe(false);
  });

  it('unions with the byte scan when the native reader cannot parse the file (synthetic unsigned marker)', async () => {
    const p = await checkProvenance(injectSyntheticC2pa(await plainJpeg(), AI), 'image/jpeg');
    expect(p.c2pa).toMatchObject({ present: true, aiGenerated: true, validated: false, method: 'byte-scan' });
  });
});

describe('isManifestValidated', () => {
  const vr = (failure: string[], success: string[]) => ({
    validation_results: {
      activeManifest: { failure: failure.map((code) => ({ code })), success: success.map((code) => ({ code })) },
    },
  });
  it('accepts a verified signature even though the signer is on no trust list', () => {
    expect(isManifestValidated(vr(['signingCredential.untrusted'], ['claimSignature.validated']))).toBe(true);
  });
  it('rejects hash mismatches, missing signature validation and unknown shapes', () => {
    expect(isManifestValidated(vr(['assertion.dataHash.mismatch'], ['claimSignature.validated']))).toBe(false);
    expect(isManifestValidated(vr([], []))).toBe(false);
    expect(isManifestValidated({})).toBe(false);
  });
  it('understands the legacy validation_status array', () => {
    expect(isManifestValidated({ validation_status: [{ code: 'signingCredential.untrusted' }] })).toBe(true);
    expect(isManifestValidated({ validation_status: [{ code: 'claimSignature.mismatch' }] })).toBe(false);
  });
});
