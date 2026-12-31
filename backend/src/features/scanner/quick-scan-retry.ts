// Which failed quick scans are worth a second try on the same scanner, and how
// long to wait first. Only temporary trouble is retried. On 2026-12-15,
// retrying pages that never settled or met a bot check rescued 1 scan in 56
// while doubling the load on the scanner, so those fail straight away.

const RETRY_CODES = new Set([
  'RATE_LIMITED',
  'SCAN_TIMEOUT',
  'REQUEST_TIMEOUT',
  'SERVICE_UNAVAILABLE',
  'SERVER_ERROR',
  'SCANNER_BROWSER_UNAVAILABLE',
  'SCANNER_BROWSER_LAUNCH_FAILED',
  'SCANNER_WORKER_FAILED',
]);

// A generic worker failure caused by the site itself will only repeat.
const PERMANENT_ERROR = /CONNECTION_REFUSED|UNKNOWN_HOST|ENOTFOUND|NXDOMAIN|DNS|INVALID_URL|CERT|SSL|TLS/i;

const RATE_LIMIT_DELAY_SECONDS = 300;
// The longest delay SQS accepts on a message.
const MAX_DELAY_SECONDS = 900;

export function isScannerFailureWorthRetrying(failure: { errorCode?: string; error?: string }): boolean {
  const code = String(failure.errorCode || 'SCANNER_WORKER_FAILED').toUpperCase();
  if (code === 'PROXY_AUTH_FAILED' || code === 'PROXY_CONNECT_FAILED' ||
      /\b407\b.*proxy authentication|proxy authentication required|NS_ERROR_PROXY_FORBIDDEN/i.test(String(failure.error || ''))) return false;
  if (code === 'SCANNER_WORKER_FAILED' && /InvalidProxy|failed to connect to proxy/i.test(String(failure.error || ''))) return false;
  if (!RETRY_CODES.has(code)) return false;
  return !(code === 'SCANNER_WORKER_FAILED' && PERMANENT_ERROR.test(String(failure.error || '')));
}

export function retryDelaySeconds(errorCode: string | undefined, baseSeconds: number): number {
  const wanted = String(errorCode || '').toUpperCase() === 'RATE_LIMITED'
    ? Math.max(baseSeconds, RATE_LIMIT_DELAY_SECONDS)
    : baseSeconds;
  return Math.min(wanted, MAX_DELAY_SECONDS);
}
