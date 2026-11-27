/**
 * Provenance shield: is this image an AI-generated or edited receipt?
 *
 * - C2PA content credentials (OpenAI/ChatGPT images, Adobe Firefly, Google, ...)
 *   embed a JUMBF manifest store. We first try `@contentauth/c2pa-node` (can
 *   cryptographically validate); if its native binary is not installed/loadable
 *   we fall back to a byte-level scan for the JUMBF/C2PA box (JPEG APP11 / PNG
 *   caBX / generic 'jumb'+'c2pa' labels) and extract claim_generator /
 *   softwareAgent / IPTC digitalSourceType. The fallback ALWAYS reports
 *   `validated: false` ("manifest detected, signature not validated").
 * - EXIF via `exifr` (camera make/model, Software, DateTimeOriginal).
 *
 * This is a shield, not a proof: a missing manifest proves nothing (platforms
 * strip metadata), and a forger can strip a manifest. It raises flags only; it
 * never clears a claim. (research 08 §3.4)
 */
import exifr from 'exifr';
import { sniffMime } from './image';
import { safeText } from './text';

export interface ProvenanceResult {
  c2pa: {
    present: boolean;
    generator?: string;
    aiGenerated: boolean;
    /** true only when c2pa-node verified the claim signature and hash bindings (the signer is NOT checked against a trust list). */
    validated: boolean;
    /** Certificate issuer / common name of the manifest signer (c2pa-node only). */
    signer?: string;
    /** How the manifest was read. */
    method?: 'c2pa-node' | 'byte-scan';
    /** Human-readable caveat, e.g. "manifest detected, signature not validated". */
    note?: string;
  };
  exif: {
    present: boolean;
    make?: string;
    model?: string;
    software?: string;
    dateTime?: string;
  };
  /** extension: other AI markers outside C2PA (IPTC DigitalSourceType in XMP, Stable Diffusion PNG text, ...). */
  aiMetadataMarker?: string;
  /** extension: what kind of container was inspected. */
  container?: 'jpeg' | 'png' | 'webp' | 'heic' | 'pdf' | 'other';
}

/** Generator strings that mean "made by an AI image tool". */
export const AI_GENERATOR_PATTERN =
  /(openai|chatgpt|dall[-·.\s]?e|gpt-?4o|gpt-?image|sora|firefly|midjourney|stable[\s-]?diffusion|stability\.?ai|sdxl|imagen|gemini|google\s*ai|nano[\s-]?banana|bing image creator|image creator|dreamstudio|leonardo\.?ai|ideogram|flux|runway|adobe\s*generative|generative\s*ai|ai[\s-]?generated)/i;

/** Software that edits or composes images (not cameras). */
export const EDITING_SOFTWARE_PATTERN =
  /(photoshop|lightroom|gimp|canva|pixelmator|affinity|paint\.net|snapseed|picsart|fotor|photopea|illustrator|figma|sketch|inkscape|capcut|pixlr|befunky|photoscape|corel|acrobat pdf library|adobe)/i;

const AI_SOURCE_TYPES = /(trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia|algorithmicMedia|compositeSynthetic)/;

/* ---------------------------- C2PA byte scan ---------------------------- */

function latin1(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
}

/** Collect JUMBF payloads from a JPEG (APP11 segments carrying 'JP' common identifier). */
function jpegJumbf(bytes: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  let i = 2; // after SOI
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1] as number;
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break; // start of scan / EOI: metadata segments are before this
    const len = ((bytes[i + 2] as number) << 8) | (bytes[i + 3] as number);
    if (len < 2) break;
    if (marker === 0xeb && i + 4 + 8 <= bytes.length) {
      // APP11: 'J' 'P' + En(2) + Z(4) then box data
      if (bytes[i + 4] === 0x4a && bytes[i + 5] === 0x50) {
        out.push(bytes.subarray(i + 4 + 8, Math.min(i + 2 + len, bytes.length)));
      }
    }
    i += 2 + len;
  }
  return out;
}

/** Collect JUMBF payloads from a PNG ('caBX' chunks). */
function pngJumbf(bytes: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  let i = 8;
  while (i + 12 <= bytes.length) {
    const len =
      ((bytes[i] as number) * 0x1000000 + ((bytes[i + 1] as number) << 16) + ((bytes[i + 2] as number) << 8) + (bytes[i + 3] as number)) >>> 0;
    const type = String.fromCharCode(bytes[i + 4] as number, bytes[i + 5] as number, bytes[i + 6] as number, bytes[i + 7] as number);
    if (type === 'caBX') out.push(bytes.subarray(i + 8, Math.min(i + 8 + len, bytes.length)));
    if (type === 'IEND') break;
    i += 12 + len;
  }
  return out;
}

/** Read a CBOR text string starting at `pos` (major type 3). Returns [value, nextPos] or null. */
function cborText(buf: Uint8Array, pos: number): [string, number] | null {
  const b = buf[pos];
  if (b === undefined || b >> 5 !== 3) return null;
  let len = b & 0x1f;
  let start = pos + 1;
  if (len === 24) {
    len = buf[start] as number;
    start += 1;
  } else if (len === 25) {
    len = ((buf[start] as number) << 8) | (buf[start + 1] as number);
    start += 2;
  } else if (len > 24) {
    return null;
  }
  if (Number.isNaN(len) || start + len > buf.length) return null;
  return [Buffer.from(buf.subarray(start, start + len)).toString('utf8'), start + len];
}

/**
 * Find the first string value following a CBOR text-string key. Handles a
 * direct value ("claim_generator": "X") and a nested map ({"name": "X"}), as used
 * by claim_generator_info and softwareAgent.
 */
function cborValueAfterKey(buf: Uint8Array, key: string): string | undefined {
  const keyBytes = Buffer.from(key, 'utf8');
  const raw = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  let from = 0;
  while (from < raw.length) {
    const idx = raw.indexOf(keyBytes, from);
    if (idx < 0) return undefined;
    from = idx + keyBytes.length;
    let pos = from;
    for (let hops = 0; hops < 4 && pos < buf.length; hops++) {
      const t = cborText(buf, pos);
      if (t) {
        // A key like "name" follows when we are inside a map; keep walking to its value.
        if (t[0] === 'name' || t[0] === 'version') {
          pos = t[1];
          continue;
        }
        return t[0];
      }
      const b = buf[pos] as number;
      const major = b >> 5;
      if (major === 5 || major === 4) {
        pos += 1; // map/array header (small sizes), step into it
        continue;
      }
      break;
    }
  }
  return undefined;
}

function jsonValueAfterKey(text: string, key: string): string | undefined {
  const m = new RegExp(`"${key}"\\s*:\\s*"([^"]{1,200})"`).exec(text);
  return m?.[1];
}

interface ScanResult {
  present: boolean;
  generator?: string;
  aiSourceType?: string;
}

/** Byte-level scan for a C2PA manifest store. */
export function scanForC2pa(bytes: Uint8Array): ScanResult {
  const type = sniffMime(bytes);
  let blobs: Uint8Array[] = [];
  if (type === 'image/jpeg') blobs = jpegJumbf(bytes);
  else if (type === 'image/png') blobs = pngJumbf(bytes);

  let target: Uint8Array;
  if (blobs.length) {
    const total = blobs.reduce((s, b) => s + b.length, 0);
    target = new Uint8Array(total);
    let off = 0;
    for (const b of blobs) {
      target.set(b, off);
      off += b.length;
    }
  } else {
    target = bytes; // generic fallback for WebP/HEIC/TIFF/unknown: scan the whole file
  }

  const text = latin1(target);
  const hasJumb = text.includes('jumb');
  const hasLabel = text.includes('c2pa');
  // Both the JUMBF box type and the 'c2pa' label must be present to avoid false positives.
  const present = hasJumb && hasLabel;
  if (!present) return { present: false };

  const generator =
    cborValueAfterKey(target, 'claim_generator_info') ??
    cborValueAfterKey(target, 'claim_generator') ??
    cborValueAfterKey(target, 'softwareAgent') ??
    jsonValueAfterKey(text, 'claim_generator') ??
    jsonValueAfterKey(text, 'softwareAgent');
  const aiSourceType = AI_SOURCE_TYPES.exec(text)?.[1];
  return {
    present: true,
    ...(generator ? { generator: safeText(generator, 80) } : {}),
    ...(aiSourceType ? { aiSourceType } : {}),
  };
}

/* ---------------------------- c2pa-node (native) ---------------------------- */

interface C2paNodeModule {
  Reader: {
    fromAsset(asset: { buffer: Buffer; mimeType: string }): Promise<{
      json(): Record<string, unknown>;
      getActive(): Record<string, unknown> | undefined;
    } | null>;
  };
}

let c2paNodePromise: Promise<C2paNodeModule | null> | undefined;

/** True when the native c2pa-node reader loaded (otherwise only the byte-scan fallback runs). */
export async function isC2paNativeAvailable(): Promise<boolean> {
  return (await loadC2paNode()) !== null;
}

/** Load @contentauth/c2pa-node once; resolves null when the package or its native binary is unavailable. */
function loadC2paNode(): Promise<C2paNodeModule | null> {
  c2paNodePromise ??= import('@contentauth/c2pa-node').then(
    (m) => m as unknown as C2paNodeModule,
    () => null,
  );
  return c2paNodePromise;
}

/**
 * Without a configured trust list c2pa-rs reports EVERY signer (even a genuine one) as
 * "untrusted". We only care whether the manifest is cryptographically intact, so that
 * code alone does not make `validated` false.
 */
const TRUST_ONLY_FAILURES = new Set(['signingCredential.untrusted']);

function codesOf(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list.map((e) => (e && typeof e === 'object' ? (e as { code?: unknown }).code : undefined)).filter((c): c is string => typeof c === 'string');
}

/**
 * validated = the claim signature verifies and nothing (hash bindings, assertions,
 * certificate validity) failed apart from the signer not being on a trust list.
 * Reads c2pa-rs `validation_results.activeManifest` (current) and the legacy
 * `validation_status` array. Unknown shapes are treated as NOT validated.
 */
export function isManifestValidated(store: Record<string, unknown>): boolean {
  const results = store['validation_results'];
  const active = results && typeof results === 'object' ? (results as Record<string, unknown>)['activeManifest'] : undefined;
  if (active && typeof active === 'object') {
    const a = active as Record<string, unknown>;
    return codesOf(a['success']).includes('claimSignature.validated') && codesOf(a['failure']).every((c) => TRUST_ONLY_FAILURES.has(c));
  }
  const legacy = store['validation_status'];
  if (Array.isArray(legacy)) return legacy.length > 0 && codesOf(legacy).every((c) => TRUST_ONLY_FAILURES.has(c));
  return false;
}

interface NativeRead {
  present: boolean;
  generator?: string;
  signer?: string;
  aiSourceType?: string;
  validated: boolean;
}

/**
 * Read with c2pa-node. Returns null when the module is unavailable or cannot parse the
 * file (the caller then relies on the byte scan); `{present:false}` when it parsed the
 * file and found no manifest.
 */
async function readWithC2paNode(bytes: Uint8Array, mimeType: string): Promise<NativeRead | null> {
  const mod = await loadC2paNode();
  if (!mod) return null;
  try {
    const reader = await mod.Reader.fromAsset({ buffer: Buffer.from(bytes), mimeType });
    if (!reader) return { present: false, validated: false };
    const active = reader.getActive() ?? {};
    const store = reader.json();
    const info = Array.isArray(active['claim_generator_info']) ? (active['claim_generator_info'] as { name?: unknown }[])[0] : undefined;
    const generator =
      (typeof info?.name === 'string' ? info.name : undefined) ??
      (typeof active['claim_generator'] === 'string' ? (active['claim_generator'] as string) : undefined);
    const sig = active['signature_info'] as { issuer?: unknown; common_name?: unknown } | undefined;
    const signer =
      typeof sig?.issuer === 'string' ? sig.issuer : typeof sig?.common_name === 'string' ? sig.common_name : undefined;
    const aiSourceType = AI_SOURCE_TYPES.exec(JSON.stringify(store))?.[1];
    return {
      present: true,
      ...(generator ? { generator: safeText(generator, 80) } : {}),
      ...(signer ? { signer: safeText(signer, 60) } : {}),
      ...(aiSourceType ? { aiSourceType } : {}),
      validated: isManifestValidated(store),
    };
  } catch {
    return null; // unparseable by the native reader: fall back to the byte scan
  }
}

/* ----------------------------------- EXIF ----------------------------------- */

async function readExif(bytes: Uint8Array): Promise<ProvenanceResult['exif']> {
  try {
    const data = (await exifr.parse(Buffer.from(bytes), {
      tiff: true,
      exif: true,
      xmp: false,
      gps: false,
      iptc: false,
      icc: false,
      jfif: false,
      pick: ['Make', 'Model', 'Software', 'DateTimeOriginal', 'CreateDate', 'ModifyDate'],
    })) as Record<string, unknown> | undefined;
    if (!data) return { present: false };
    const str = (v: unknown, max: number): string | undefined =>
      typeof v === 'string' && v.trim() ? safeText(v, max) : undefined;
    const dt = data['DateTimeOriginal'] ?? data['CreateDate'] ?? data['ModifyDate'];
    const dateTime = dt instanceof Date && !Number.isNaN(dt.getTime()) ? dt.toISOString() : str(dt, 40);
    const make = str(data['Make'], 40);
    const model = str(data['Model'], 60);
    const software = str(data['Software'], 80);
    const present = !!(make || model || software || dateTime);
    return { present, ...(make ? { make } : {}), ...(model ? { model } : {}), ...(software ? { software } : {}), ...(dateTime ? { dateTime } : {}) };
  } catch {
    return { present: false };
  }
}

/** PDFs carry Producer / Creator in the Info dictionary (not EXIF). */
function readPdfSoftware(bytes: Uint8Array): string | undefined {
  const text = latin1(bytes.subarray(0, Math.min(bytes.length, 2_000_000)));
  const m = /\/(?:Producer|Creator)\s*\(([^)]{1,100})\)/.exec(text);
  return m?.[1] ? safeText(m[1], 80) : undefined;
}

/** Other AI markers that live outside C2PA: IPTC DigitalSourceType in XMP, Stable Diffusion PNG text. */
function scanOtherAiMarkers(bytes: Uint8Array): string | undefined {
  const text = latin1(bytes.subarray(0, Math.min(bytes.length, 4_000_000)));
  const src = AI_SOURCE_TYPES.exec(text)?.[1];
  if (src) return `IPTC DigitalSourceType ${src}`;
  if (/tEXtparameters\0[^\0]{0,2000}(Steps:|Sampler:|Negative prompt:)/.test(text)) return 'Stable Diffusion generation parameters (PNG text)';
  return undefined;
}

/* ------------------------------------ API ------------------------------------ */

function containerOf(type: ReturnType<typeof sniffMime>): ProvenanceResult['container'] {
  switch (type) {
    case 'image/jpeg':
      return 'jpeg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/heic':
      return 'heic';
    case 'application/pdf':
      return 'pdf';
    default:
      return 'other';
  }
}

/**
 * Inspect the ORIGINAL uploaded bytes (re-encoding strips metadata, so call this
 * before prepareImage). `mimeType` is only a hint for c2pa-node; the container is
 * sniffed from the bytes.
 */
export async function checkProvenance(bytes: Uint8Array, mimeType: string): Promise<ProvenanceResult> {
  const type = sniffMime(bytes);
  const container = containerOf(type);

  if (type === 'application/pdf') {
    const software = readPdfSoftware(bytes);
    return {
      c2pa: { present: false, aiGenerated: false, validated: false },
      exif: { present: !!software, ...(software ? { software } : {}) },
      container,
    };
  }

  const effectiveMime = type && type !== 'image/heic' ? type : mimeType || 'application/octet-stream';
  // Native reader first (can verify signatures). Its answer is UNIONED with the byte scan so a
  // manifest the native reader cannot parse (damaged, unsupported, tampered) is still detected.
  const native = await readWithC2paNode(bytes, effectiveMime);
  const scan = scanForC2pa(bytes);
  const nativeFound = native?.present === true;
  const present = nativeFound || scan.present;
  const generator = (nativeFound ? native.generator : undefined) ?? scan.generator;
  const aiSourceType = (nativeFound ? native.aiSourceType : undefined) ?? scan.aiSourceType;
  const validated = nativeFound ? native.validated : false;
  const aiGenerated = present && (!!aiSourceType || (generator ? AI_GENERATOR_PATTERN.test(generator) : false));
  const signer = nativeFound ? native.signer : undefined;
  const c2pa: ProvenanceResult['c2pa'] = {
    present,
    aiGenerated,
    validated,
    ...(generator ? { generator } : {}),
    ...(signer ? { signer } : {}),
    ...(present ? { method: nativeFound ? ('c2pa-node' as const) : ('byte-scan' as const) } : {}),
    ...(present
      ? { note: validated ? 'content credentials validated (signer trust list not checked)' : 'manifest detected, signature not validated' }
      : {}),
  };

  const [exif] = await Promise.all([readExif(bytes)]);
  const aiMetadataMarker = scanOtherAiMarkers(bytes);
  return { c2pa, exif, container, ...(aiMetadataMarker ? { aiMetadataMarker } : {}) };
}
