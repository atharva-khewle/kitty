// Minimal typings for the pure-JS `heic-convert` package (ships no types).
declare module 'heic-convert' {
  interface ConvertOptions {
    buffer: ArrayBufferLike | Uint8Array;
    format: 'JPEG' | 'PNG';
    /** 0..1, JPEG only. */
    quality?: number;
  }
  function convert(options: ConvertOptions): Promise<ArrayBuffer>;
  export default convert;
}
