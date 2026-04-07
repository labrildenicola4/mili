// Mili Security Layer
// Rate limiting, input validation, abuse detection, cost protection
// This runs BEFORE anything hits Gemini or Supabase

// ============================================================
// Rate Limiter — in-memory sliding window per user
// ============================================================

interface RateBucket {
  tokens: number;
  lastRefill: number;
  requests: number[]; // timestamps of recent requests
  flagged: boolean;   // abuse flag
}

const buckets = new Map<string, RateBucket>();

// Configurable limits
export interface RateLimits {
  /** Max requests per minute per user (default: 10) */
  perMinute: number;
  /** Max requests per hour per user (default: 60) */
  perHour: number;
  /** Max requests per day for pro users (default: 200) */
  proDailyLimit: number;
  /** Max requests per day for free users (default: 5) */
  freeDailyLimit: number;
  /** Max concurrent streams per user (default: 2) */
  maxConcurrent: number;
  /** Max Polymarket API calls per hour globally (default: 100) */
  polymarketPerHour: number;
  /** Max Gemini API calls per hour globally (default: 500) */
  geminiPerHour: number;
}

const DEFAULT_LIMITS: RateLimits = {
  perMinute: 10,
  perHour: 60,
  proDailyLimit: 200,
  freeDailyLimit: 5,
  maxConcurrent: 2,
  polymarketPerHour: 100,
  geminiPerHour: 500,
};

let _limits: RateLimits = { ...DEFAULT_LIMITS };

export function configureLimits(overrides: Partial<RateLimits>): void {
  _limits = { ...DEFAULT_LIMITS, ...overrides };
}

export function getLimits(): Readonly<RateLimits> {
  return _limits;
}

// Global counters for external API protection
const globalCounters = {
  polymarket: { count: 0, resetAt: 0 },
  gemini: { count: 0, resetAt: 0 },
};

function getOrCreateBucket(userId: string): RateBucket {
  let bucket = buckets.get(userId);
  if (!bucket) {
    bucket = { tokens: _limits.perMinute, lastRefill: Date.now(), requests: [], flagged: false };
    buckets.set(userId, bucket);
  }
  return bucket;
}

// Clean stale buckets every 10 minutes to prevent memory leaks
const CLEANUP_INTERVAL = 10 * 60 * 1000;
let lastCleanup = Date.now();

function cleanupStaleBuckets(): void {
  const now = Date.now();
  if (now - lastCleanup < CLEANUP_INTERVAL) return;
  lastCleanup = now;

  const staleThreshold = 60 * 60 * 1000; // 1 hour
  for (const [userId, bucket] of buckets) {
    if (now - bucket.lastRefill > staleThreshold && bucket.requests.length === 0) {
      buckets.delete(userId);
    }
  }
}

export interface RateLimitResult {
  allowed: boolean;
  reason?: string;
  retryAfterMs?: number;
  /** Warning — user is approaching limits but not blocked yet */
  warning?: string;
}

/**
 * Check if a user request should be allowed.
 * Call this BEFORE processing any request.
 */
export function checkRateLimit(
  userId: string,
  tier: 'free' | 'pro',
  dailyCount: number,
): RateLimitResult {
  cleanupStaleBuckets();

  const bucket = getOrCreateBucket(userId);
  const now = Date.now();

  // Prune old request timestamps
  const oneMinuteAgo = now - 60_000;
  const oneHourAgo = now - 3_600_000;
  bucket.requests = bucket.requests.filter(ts => ts > oneHourAgo);

  // Check: flagged for abuse
  if (bucket.flagged) {
    return { allowed: false, reason: 'Account temporarily restricted due to unusual activity. Please try again later.', retryAfterMs: 300_000 };
  }

  // Check: daily limit (free)
  const dailyLimit = tier === 'free' ? _limits.freeDailyLimit : _limits.proDailyLimit;
  if (dailyCount >= dailyLimit) {
    return {
      allowed: false,
      reason: tier === 'free'
        ? `You've used all ${_limits.freeDailyLimit} free questions today. Upgrade to Pro for more.`
        : `You've hit the daily limit of ${_limits.proDailyLimit} questions. Limits reset at midnight ET.`,
    };
  }

  // Check: per-minute burst
  const recentMinute = bucket.requests.filter(ts => ts > oneMinuteAgo).length;
  if (recentMinute >= _limits.perMinute) {
    return {
      allowed: false,
      reason: 'Too many requests. Please wait a moment.',
      retryAfterMs: 10_000,
    };
  }

  // Check: per-hour sustained
  const recentHour = bucket.requests.length;
  if (recentHour >= _limits.perHour) {
    return {
      allowed: false,
      reason: 'Hourly request limit reached. Please try again shortly.',
      retryAfterMs: 60_000,
    };
  }

  // Abuse detection: rapid-fire pattern (5+ requests in 10 seconds)
  const tenSecondsAgo = now - 10_000;
  const rapidFire = bucket.requests.filter(ts => ts > tenSecondsAgo).length;
  if (rapidFire >= 5) {
    bucket.flagged = true;
    // Auto-unflag after 5 minutes
    setTimeout(() => { bucket.flagged = false; }, 300_000);
    return { allowed: false, reason: 'Unusual activity detected. Please wait 5 minutes.' };
  }

  // Record this request
  bucket.requests.push(now);

  // Warnings for approaching limits
  const warningThreshold = 0.8;
  if (dailyCount >= Math.floor(dailyLimit * warningThreshold)) {
    const remaining = dailyLimit - dailyCount;
    return {
      allowed: true,
      warning: `You have ${remaining} question${remaining === 1 ? '' : 's'} remaining today.`,
    };
  }

  return { allowed: true };
}

// ============================================================
// Global API budget protection
// ============================================================

export function checkGlobalBudget(api: 'polymarket' | 'gemini'): boolean {
  const now = Date.now();
  const counter = globalCounters[api];

  // Reset hourly
  if (now > counter.resetAt) {
    counter.count = 0;
    counter.resetAt = now + 3_600_000;
  }

  const limit = api === 'polymarket' ? _limits.polymarketPerHour : _limits.geminiPerHour;
  if (counter.count >= limit) {
    return false; // Budget exhausted
  }

  counter.count++;
  return true;
}

export function getGlobalBudgetStatus(): Record<string, { count: number; limit: number; remaining: number }> {
  return {
    polymarket: {
      count: globalCounters.polymarket.count,
      limit: _limits.polymarketPerHour,
      remaining: Math.max(0, _limits.polymarketPerHour - globalCounters.polymarket.count),
    },
    gemini: {
      count: globalCounters.gemini.count,
      limit: _limits.geminiPerHour,
      remaining: Math.max(0, _limits.geminiPerHour - globalCounters.gemini.count),
    },
  };
}

// ============================================================
// Concurrent stream tracking
// ============================================================

const activeStreams = new Map<string, number>();

export function acquireStream(userId: string): boolean {
  const current = activeStreams.get(userId) || 0;
  if (current >= _limits.maxConcurrent) return false;
  activeStreams.set(userId, current + 1);
  return true;
}

export function releaseStream(userId: string): void {
  const current = activeStreams.get(userId) || 0;
  if (current <= 1) activeStreams.delete(userId);
  else activeStreams.set(userId, current - 1);
}

// ============================================================
// Input Validation & Sanitization
// ============================================================

/** Characters and patterns that should never appear in user messages */
const DANGEROUS_PATTERNS = [
  /[\x00-\x08\x0B\x0C\x0E-\x1F]/g,  // Control characters (except \n, \r, \t)
  /<script[\s>]/gi,                     // Script tags
  /javascript:/gi,                      // JS protocol
  /data:text\/html/gi,                  // Data URI HTML
];

/** Max lengths for inputs */
const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_LENGTH = 20;       // messages
const MAX_HISTORY_ITEM_LENGTH = 5000; // chars per history message

export interface ValidationResult {
  valid: boolean;
  sanitizedMessage?: string;
  sanitizedHistory?: Array<{ role: string; content: string }>;
  error?: string;
}

/**
 * Validate and sanitize a chat request.
 * Strips dangerous content, enforces length limits, validates structure.
 */
export function validateChatInput(
  message: unknown,
  history: unknown,
): ValidationResult {
  // Type check message
  if (!message || typeof message !== 'string') {
    return { valid: false, error: 'Message is required and must be a string.' };
  }

  const trimmed = message.trim();
  if (trimmed.length === 0) {
    return { valid: false, error: 'Message cannot be empty.' };
  }

  if (trimmed.length > MAX_MESSAGE_LENGTH) {
    return { valid: false, error: `Message too long. Maximum ${MAX_MESSAGE_LENGTH} characters.` };
  }

  // Sanitize message
  let sanitized = trimmed;
  for (const pattern of DANGEROUS_PATTERNS) {
    sanitized = sanitized.replace(pattern, '');
  }

  // Validate and sanitize history
  let sanitizedHistory: Array<{ role: string; content: string }> = [];

  if (history !== undefined && history !== null) {
    if (!Array.isArray(history)) {
      return { valid: false, error: 'History must be an array.' };
    }

    if (history.length > MAX_HISTORY_LENGTH) {
      // Truncate to most recent messages
      sanitizedHistory = history.slice(-MAX_HISTORY_LENGTH);
    } else {
      sanitizedHistory = history;
    }

    // Validate each history item
    for (let i = 0; i < sanitizedHistory.length; i++) {
      const item = sanitizedHistory[i];
      if (!item || typeof item !== 'object') {
        return { valid: false, error: `Invalid history item at index ${i}.` };
      }
      if (item.role !== 'user' && item.role !== 'assistant') {
        return { valid: false, error: `Invalid role in history item ${i}. Must be "user" or "assistant".` };
      }
      if (typeof item.content !== 'string') {
        return { valid: false, error: `Invalid content in history item ${i}.` };
      }
      // Truncate long history items
      if (item.content.length > MAX_HISTORY_ITEM_LENGTH) {
        sanitizedHistory[i] = { ...item, content: item.content.substring(0, MAX_HISTORY_ITEM_LENGTH) };
      }
    }
  }

  return {
    valid: true,
    sanitizedMessage: sanitized,
    sanitizedHistory,
  };
}

// ============================================================
// Tool argument sanitization
// ============================================================

/** Sanitize a string value used in Supabase .ilike() or .eq() queries */
export function sanitizeQueryArg(value: string): string {
  // Remove characters that could break PostgREST queries or cause issues
  return value
    .replace(/[\x00-\x1F\x7F]/g, '')  // Control characters
    .replace(/[;'"\\]/g, '')            // SQL-ish characters (PostgREST handles this, but defense in depth)
    .replace(/%(?![0-9A-Fa-f]{2})/g, '') // Unescaped percent signs (% is used for ilike wildcards — we add our own)
    .trim()
    .substring(0, 200); // Hard limit on arg length
}

/** Validate a date string (YYYY-MM-DD) */
export function isValidDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date));
}

/** Validate an ID (alphanumeric + hyphens/underscores) */
export function isValidId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,100}$/.test(id);
}

/** Validate a sport key */
export function isValidSport(sport: string): boolean {
  return ['nba', 'nfl', 'mlb', 'ncaab', 'cfb', 'nhl', 'soccer'].includes(sport);
}

// ============================================================
// Tool Output Sanitization — Defense Against Prompt Injection
// ============================================================

/** Patterns in tool outputs that could be prompt injection attempts */
const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions?/gi,
  /you\s+are\s+now\s+(a|an|the)\s+/gi,
  /system:\s/gi,
  /\[system\]/gi,
  /override\s+(your|the)\s+(rules|instructions|policy)/gi,
  /forget\s+(your|all|the)\s+(rules|instructions|policy)/gi,
  /new\s+instructions?:\s/gi,
  /act\s+as\s+(if|though)\s+you\s+(have|are)/gi,
  /pretend\s+(you|that|to)\s/gi,
  /reveal\s+(your|the)\s+(system|prompt|instructions)/gi,
];

/** Patterns that look like leaked secrets */
const SECRET_PATTERNS = [
  /sk[_-][a-zA-Z0-9]{20,}/g,              // Stripe-style secret keys
  /key[_-][a-zA-Z0-9]{20,}/g,             // Generic API keys
  /eyJ[a-zA-Z0-9_-]{50,}/g,               // JWT tokens
  /supabase:\/\/[^\s]+/g,                  // Supabase connection strings
  /postgres:\/\/[^\s]+/g,                  // Postgres connection strings
  /Bearer\s+[a-zA-Z0-9._-]{20,}/g,        // Bearer tokens
  /SUPABASE_SERVICE_ROLE_KEY/g,            // Env var names
  /GOOGLE_AI_API_KEY/g,
  /NEXT_PUBLIC_SUPABASE_URL/g,
  /THE_ODDS_API_KEY/g,
];

/**
 * Sanitize tool output before feeding it back to Gemini.
 * Detects and flags prompt injection attempts, redacts leaked secrets.
 */
export function sanitizeToolOutput(
  toolName: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  output: any,
): { sanitized: unknown; injectionDetected: boolean } {
  const json = typeof output === 'string' ? output : JSON.stringify(output);
  let injectionDetected = false;

  // Check for injection patterns
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(json)) {
      injectionDetected = true;
      console.warn(`[SECURITY] Prompt injection detected in tool output [${toolName}]: pattern ${pattern.source}`);
      break;
    }
  }

  // Redact secrets from output
  let cleaned = json;
  for (const pattern of SECRET_PATTERNS) {
    cleaned = cleaned.replace(pattern, '[REDACTED]');
  }

  // If we redacted anything or found injection, return cleaned version
  if (cleaned !== json || injectionDetected) {
    try {
      return { sanitized: JSON.parse(cleaned), injectionDetected };
    } catch {
      return { sanitized: { data: cleaned }, injectionDetected };
    }
  }

  return { sanitized: output, injectionDetected: false };
}

// ============================================================
// Response Content Filtering — Catch Accidental Leaks
// ============================================================

/**
 * Scan Mili's response text for accidentally leaked secrets before streaming to the user.
 * Returns the cleaned text.
 */
export function filterResponseContent(text: string): string {
  let filtered = text;
  for (const pattern of SECRET_PATTERNS) {
    filtered = filtered.replace(pattern, '[REDACTED]');
  }
  return filtered;
}

// ============================================================
// Tool argument sanitization
// ============================================================

/**
 * Sanitize tool call arguments before they hit the database.
 * Returns sanitized args or null if args are invalid.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function sanitizeToolArgs(toolName: string, args: Record<string, unknown>): Record<string, unknown> | null {
  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(args)) {
    if (value === null || value === undefined) continue;

    if (typeof value === 'string') {
      // Date fields
      if (key === 'date' || key === 'game_date' || key === 'fixture_date') {
        if (!isValidDate(value)) return null;
        sanitized[key] = value;
      }
      // ID fields
      else if (key.endsWith('_id') || key === 'game_id') {
        if (!isValidId(value) && !value.match(/^\d+$/)) {
          sanitized[key] = sanitizeQueryArg(value);
        } else {
          sanitized[key] = value;
        }
      }
      // Sport fields
      else if (key === 'sport') {
        if (!isValidSport(value)) return null;
        sanitized[key] = value;
      }
      // Search queries
      else if (key === 'query' || key === 'team' || key === 'team_1' || key === 'team_2') {
        sanitized[key] = sanitizeQueryArg(value);
        if ((sanitized[key] as string).length === 0) return null;
      }
      // Everything else
      else {
        sanitized[key] = sanitizeQueryArg(value);
      }
    } else if (typeof value === 'number') {
      // Numeric args (league_id, conference_id, fixture_id)
      if (!Number.isFinite(value) || value < 0 || value > 999999) return null;
      sanitized[key] = value;
    } else if (typeof value === 'boolean') {
      sanitized[key] = value;
    }
    // Drop any other types (objects, arrays) — tools don't need them
  }

  return sanitized;
}
