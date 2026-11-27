/**
 * Browser- and Node-safe canonicalisation + hashing (no `node:` imports).
 *
 * Exposed as the `@kitty/agent/canonical` subpath so the web proof page can
 * recompute `verdict_hash` in the browser with exactly the same algorithm the
 * agent used on the server (CONTRACT §2).
 */

/**
 * Canonical JSON: object keys sorted recursively (by UTF-16 code unit order, the
 * default JS sort), no whitespace, `undefined` object members dropped (as
 * JSON.stringify does), arrays keep their order. Throws on values JSON cannot
 * represent faithfully (NaN, Infinity, bigint, functions, symbols).
 */
export function canonicalJson(value: unknown): string {
  return canon(value, 'root');
}

function canon(v: unknown, path: string): string {
  if (v === null) return 'null';
  switch (typeof v) {
    case 'string':
      return JSON.stringify(v);
    case 'boolean':
      return v ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(v)) throw new TypeError(`canonicalJson: non-finite number at ${path}`);
      // -0 serialises as "0" in JSON.stringify; keep that behaviour.
      return JSON.stringify(v);
    case 'undefined':
      throw new TypeError(`canonicalJson: undefined at ${path}`);
    case 'object': {
      if (Array.isArray(v)) {
        return '[' + v.map((x, i) => canon(x === undefined ? null : x, `${path}[${i}]`)).join(',') + ']';
      }
      const toJSON = (v as { toJSON?: () => unknown }).toJSON;
      if (typeof toJSON === 'function') return canon(toJSON.call(v), path);
      const obj = v as Record<string, unknown>;
      const keys = Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort();
      return '{' + keys.map((k) => `${JSON.stringify(k)}:${canon(obj[k], `${path}.${k}`)}`).join(',') + '}';
    }
    default:
      throw new TypeError(`canonicalJson: unsupported ${typeof v} at ${path}`);
  }
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += (bytes[i] as number).toString(16).padStart(2, '0');
  return out;
}

/** SHA-256 via WebCrypto (browser and Node >= 20). */
export async function sha256HexAsync(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  // Copy into a fresh ArrayBuffer-backed view: satisfies BufferSource typing for any Uint8Array.
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return bytesToHex(new Uint8Array(digest));
}

/** verdict_hash = SHA-256(canonicalJson(verdict)). The proof page calls this and compares with the chain. */
export function verdictHashAsync(verdict: unknown): Promise<string> {
  return sha256HexAsync(canonicalJson(verdict));
}
