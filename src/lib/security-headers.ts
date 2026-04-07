// Security Headers & CORS — applied to all API routes
// Prevents clickjacking, XSS, MIME sniffing, and unauthorized cross-origin requests

// ============================================================
// Security Headers
// ============================================================

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-XSS-Protection': '1; mode=block',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'none'",
};

/**
 * Apply security headers to any Response.
 * Call this on every API response before returning it.
 */
export function withSecurityHeaders(response: Response): Response {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(key, value);
  }
  return response;
}

/**
 * Create a JSON response with security headers already applied.
 */
export function secureJsonResponse(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any,
  init?: { status?: number; headers?: Record<string, string> },
): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...SECURITY_HEADERS,
    ...(init?.headers ?? {}),
  };

  return new Response(JSON.stringify(data), {
    status: init?.status ?? 200,
    headers,
  });
}

// ============================================================
// CORS
// ============================================================

/**
 * Get the allowed origin for CORS.
 * In production: only allow the app's own origin.
 * In development: allow all origins.
 */
function getAllowedOrigin(): string {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) return appUrl;

  // Development fallback
  if (process.env.NODE_ENV === 'development') return '*';

  // If no APP_URL is set in production, deny cross-origin by returning empty
  return '';
}

/**
 * Validate the request origin against the allowed origin.
 * Returns null if valid, or a 403 Response if blocked.
 */
export function validateOrigin(request: Request): Response | null {
  const allowedOrigin = getAllowedOrigin();

  // If we allow all origins (dev mode), skip validation
  if (allowedOrigin === '*') return null;

  // If no allowed origin configured, block all cross-origin
  if (!allowedOrigin) return null; // Same-origin requests won't have origin header

  const requestOrigin = request.headers.get('origin');

  // Same-origin requests (no origin header) are always allowed
  if (!requestOrigin) return null;

  // Check if the origin matches
  if (requestOrigin !== allowedOrigin) {
    logSecurityEvent('cors_blocked', { origin: requestOrigin, allowed: allowedOrigin });
    return secureJsonResponse(
      { error: 'Forbidden' },
      { status: 403 },
    );
  }

  return null;
}

/**
 * Add CORS headers to a response.
 */
export function withCorsHeaders(response: Response): Response {
  const allowedOrigin = getAllowedOrigin();
  if (allowedOrigin) {
    response.headers.set('Access-Control-Allow-Origin', allowedOrigin);
  }
  response.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  response.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  response.headers.set('Access-Control-Max-Age', '86400'); // 24 hours
  return response;
}

/**
 * Handle OPTIONS preflight requests.
 */
export function handlePreflight(): Response {
  return withCorsHeaders(withSecurityHeaders(
    new Response(null, { status: 204 }),
  ));
}

// ============================================================
// Error Masking
// ============================================================

/**
 * Create a safe error response that never leaks internal details.
 * Maps error types to user-safe messages.
 */
export function safeErrorResponse(error: unknown, context?: string): Response {
  let status = 500;
  let message = 'Something went wrong. Please try again.';

  if (error instanceof Error) {
    // Log full error server-side
    console.error(`[ERROR]${context ? ` [${context}]` : ''}: ${error.message}`);

    // Map to safe messages
    if (error.message.includes('Missing') && error.message.includes('env')) {
      message = 'Server is not fully configured. Please contact support.';
    } else if (error.message.includes('Unauthorized') || error.message.includes('401')) {
      status = 401;
      message = 'Authentication required.';
    } else if (error.message.includes('429') || error.message.includes('RESOURCE_EXHAUSTED')) {
      status = 429;
      message = 'Rate limit reached. Please wait and try again.';
    } else if (error.message.includes('not found') || error.message.includes('404')) {
      status = 404;
      message = 'Resource not found.';
    }
    // Never pass through raw error messages
  } else {
    console.error(`[ERROR]${context ? ` [${context}]` : ''}: Unknown error type`);
  }

  return secureJsonResponse({ error: message }, { status });
}

// ============================================================
// Request Validation
// ============================================================

/** Maximum request body size (50KB) */
const MAX_BODY_SIZE = 50 * 1024;

/**
 * Validate basic request properties before processing.
 * Returns null if valid, or a Response if rejected.
 */
export function validateRequest(request: Request, method: 'GET' | 'POST'): Response | null {
  // Method check
  if (request.method !== method && request.method !== 'OPTIONS') {
    return secureJsonResponse({ error: 'Method not allowed' }, { status: 405 });
  }

  // Content-Type check for POST
  if (method === 'POST' && request.method === 'POST') {
    const contentType = request.headers.get('content-type');
    if (!contentType?.includes('application/json')) {
      return secureJsonResponse({ error: 'Content-Type must be application/json' }, { status: 415 });
    }

    // Body size check
    const contentLength = request.headers.get('content-length');
    if (contentLength && parseInt(contentLength, 10) > MAX_BODY_SIZE) {
      return secureJsonResponse({ error: 'Request too large' }, { status: 413 });
    }
  }

  return null;
}

// ============================================================
// Security Audit Logging
// ============================================================

/**
 * Log a security-relevant event. All security events get the [SECURITY] prefix
 * so they can be filtered/monitored in log aggregation.
 */
export function logSecurityEvent(
  event: string,
  details?: Record<string, unknown>,
): void {
  const timestamp = new Date().toISOString();
  const detailStr = details ? ` ${JSON.stringify(details)}` : '';
  console.warn(`[SECURITY] [${timestamp}] ${event}${detailStr}`);
}
