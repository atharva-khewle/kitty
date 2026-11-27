// UTF-8 helpers that do not depend on the runtime having TextEncoder / TextDecoder (Hermes versions
// differ). Uses the native codecs when present and an escape/unescape fallback otherwise.

export function utf8Encode(s: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s)
  const binary = unescape(encodeURIComponent(s))
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

export function utf8Decode(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(bytes)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  try {
    return decodeURIComponent(escape(binary))
  } catch {
    return binary
  }
}
