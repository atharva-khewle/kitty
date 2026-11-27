/** Errors thrown by the agent package. */

export type ExtractionErrorCode =
  | 'unsupported_source' // no provider configured for this source kind
  | 'unsafe_url' // SSRF guard rejected the URL
  | 'unsupported_file' // bytes are not an image / PDF we can handle
  | 'too_large'
  | 'invalid_output' // model/provider returned something we cannot validate
  | 'refused' // model declined (stop_reason refusal)
  | 'truncated' // hit max_tokens
  | 'prompt_injection_detected' // provider-side injection scan tripped
  | 'provider_error'; // network / 5xx / rate limit

export class ExtractionError extends Error {
  readonly code: ExtractionErrorCode;
  /** true => infrastructure problem; callers should retry later rather than record a verdict. */
  readonly retryable: boolean;
  constructor(code: ExtractionErrorCode, message: string, opts: { retryable?: boolean; cause?: unknown } = {}) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = 'ExtractionError';
    this.code = code;
    this.retryable = opts.retryable ?? false;
  }
}

/**
 * Codes that mean "this particular document/URL cannot be processed" (as
 * opposed to "our infrastructure is down"). The pipeline turns these into a
 * flagged verdict for human review; anything else is rethrown so the caller
 * can retry or surface a 5xx.
 */
export const CONTENT_FAILURE_CODES: ReadonlySet<ExtractionErrorCode> = new Set<ExtractionErrorCode>([
  'unsafe_url',
  'unsupported_file',
  'too_large',
  'invalid_output',
  'refused',
  'truncated',
  'prompt_injection_detected',
]);

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}
