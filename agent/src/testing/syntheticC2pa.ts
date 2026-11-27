/**
 * SYNTHETIC C2PA-LIKE MARKER, FOR TESTS AND FIXTURES ONLY.
 *
 * Builds a minimal JUMBF box tree (jumb > jumd labelled "c2pa", jumb > cbor) that
 * carries a claim_generator, a softwareAgent and optionally the IPTC
 * digitalSourceType "trainedAlgorithmicMedia", and embeds it in a JPEG as APP11
 * segments, the way real C2PA-enabled tools do. It is NOT a valid, signed C2PA
 * manifest: there is no signature, so a real validator would reject it. It
 * exists so the byte-scan fallback and the pipeline can be tested without
 * downloading real AI-generated images.
 */

const enc = new TextEncoder();

function u32(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** ISO BMFF-style box: LBox(4) + TBox(4) + payload. */
function box(type: string, payload: Uint8Array): Uint8Array {
  return concat(u32(8 + payload.length), enc.encode(type), payload);
}

/* ---- tiny CBOR encoder (text, maps, arrays; small sizes only) ---- */
const cText = (s: string): Uint8Array => {
  const b = enc.encode(s);
  return b.length < 24 ? concat(new Uint8Array([0x60 | b.length]), b) : concat(new Uint8Array([0x78, b.length]), b);
};
const cMap = (entries: [string, Uint8Array][]): Uint8Array =>
  concat(new Uint8Array([0xa0 | entries.length]), ...entries.flatMap(([k, v]) => [cText(k), v]));
const cArr = (items: Uint8Array[]): Uint8Array => concat(new Uint8Array([0x80 | items.length]), ...items);

/** UUID of the C2PA manifest-store JUMBF content type. */
const C2PA_UUID = new Uint8Array([0x63, 0x32, 0x70, 0x61, 0x00, 0x11, 0x00, 0x10, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71]);

function jumd(label: string): Uint8Array {
  return box('jumd', concat(C2PA_UUID, new Uint8Array([0x03]), enc.encode(label + '\0')));
}

export interface SyntheticC2paOptions {
  /** claim_generator / softwareAgent string. */
  generator: string;
  /** Include the IPTC "trainedAlgorithmicMedia" digital source type (AI-generated). */
  aiGenerated: boolean;
}

export function buildSyntheticJumbf(opts: SyntheticC2paOptions): Uint8Array {
  const action = cMap([
    ['action', cText(opts.aiGenerated ? 'c2pa.created' : 'c2pa.edited')],
    ...(opts.aiGenerated
      ? ([['digitalSourceType', cText('http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia')]] as [string, Uint8Array][])
      : []),
    ['softwareAgent', cText(opts.generator)],
  ]);
  const manifest = cMap([
    ['claim_generator', cText(opts.generator)],
    ['claim_generator_info', cArr([cMap([['name', cText(opts.generator)]])])],
    ['assertions', cArr([cMap([['label', cText('c2pa.actions')], ['data', cMap([['actions', cArr([action])]])]])])],
    ['note', cText('SYNTHETIC test marker, unsigned, not a real C2PA manifest')],
  ]);
  const inner = box('jumb', concat(jumd('synthetic.manifest'), box('cbor', manifest)));
  return box('jumb', concat(jumd('c2pa'), inner));
}

/** Embed the synthetic JUMBF into a JPEG as an APP11 ('JP') segment right after SOI. */
export function injectSyntheticC2pa(jpeg: Uint8Array, opts: SyntheticC2paOptions): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('not a JPEG');
  const jumbf = buildSyntheticJumbf(opts);
  const header = concat(enc.encode('JP'), new Uint8Array([0x00, 0x01]), u32(1)); // 'JP' + En + Z
  const len = 2 + header.length + jumbf.length;
  if (len > 0xffff) throw new Error('synthetic manifest too large for one APP11 segment');
  const seg = concat(new Uint8Array([0xff, 0xeb, (len >> 8) & 0xff, len & 0xff]), header, jumbf);
  return concat(jpeg.subarray(0, 2), seg, jpeg.subarray(2));
}
