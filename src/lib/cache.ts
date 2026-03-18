// Mili Response Cache
// In-memory LRU cache for common queries and Polymarket odds
// Prevents redundant Gemini/Polymarket calls for the same questions

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  hits: number;
}

export class ResponseCache<T = unknown> {
  private cache = new Map<string, CacheEntry<T>>();
  private readonly maxSize: number;
  private readonly defaultTTLMs: number;

  constructor(maxSize = 200, defaultTTLMs = 5 * 60 * 1000) {
    this.maxSize = maxSize;
    this.defaultTTLMs = defaultTTLMs;
  }

  get(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;

    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }

    entry.hits++;
    return entry.value;
  }

  set(key: string, value: T, ttlMs?: number): void {
    // Evict if at capacity — remove least recently used (lowest hits + oldest)
    if (this.cache.size >= this.maxSize) {
      this.evict();
    }

    this.cache.set(key, {
      value,
      expiresAt: Date.now() + (ttlMs ?? this.defaultTTLMs),
      hits: 0,
    });
  }

  has(key: string): boolean {
    const entry = this.cache.get(key);
    if (!entry) return false;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return false;
    }
    return true;
  }

  clear(): void {
    this.cache.clear();
  }

  get size(): number {
    return this.cache.size;
  }

  stats(): { size: number; maxSize: number; hitRate: string } {
    let totalHits = 0;
    for (const entry of this.cache.values()) {
      totalHits += entry.hits;
    }
    return {
      size: this.cache.size,
      maxSize: this.maxSize,
      hitRate: this.cache.size > 0 ? `${Math.round(totalHits / this.cache.size)}` : '0',
    };
  }

  private evict(): void {
    // Remove expired entries first
    const now = Date.now();
    for (const [key, entry] of this.cache) {
      if (now > entry.expiresAt) {
        this.cache.delete(key);
      }
    }

    // If still at capacity, remove lowest-hit entry
    if (this.cache.size >= this.maxSize) {
      let lowestKey: string | null = null;
      let lowestHits = Infinity;
      for (const [key, entry] of this.cache) {
        if (entry.hits < lowestHits) {
          lowestHits = entry.hits;
          lowestKey = key;
        }
      }
      if (lowestKey) this.cache.delete(lowestKey);
    }
  }
}

// ============================================================
// Singleton caches for different data types
// ============================================================

/** Cache for Polymarket odds — 5 min TTL (odds shift frequently) */
export const oddsCache = new ResponseCache(100, 5 * 60 * 1000);

/** Cache for tool results (standings, games) — 2 min TTL for live, 30 min for static */
export const toolResultCache = new ResponseCache(300, 2 * 60 * 1000);

/** Cache for broadcast stats — 15 min TTL (computed from historical data, changes slowly) */
export const broadcastStatsCache = new ResponseCache(50, 15 * 60 * 1000);

// ============================================================
// Cache key builders
// ============================================================

export function buildToolCacheKey(toolName: string, args: Record<string, unknown>): string {
  const sortedArgs = Object.keys(args)
    .sort()
    .map(k => `${k}=${args[k]}`)
    .join('&');
  return `tool:${toolName}:${sortedArgs}`;
}

export function buildOddsCacheKey(sport: string, homeTeam: string, awayTeam: string, date: string): string {
  return `odds:${sport}:${homeTeam}:${awayTeam}:${date}`;
}

/** Determine TTL based on tool type */
export function getTTLForTool(toolName: string): number {
  // Live data — short TTL
  if (toolName.includes('games') || toolName.includes('fixtures') || toolName === 'get_win_probability') {
    return 60_000; // 1 min
  }
  // Odds — medium TTL
  if (toolName.includes('odds')) {
    return 5 * 60_000; // 5 min
  }
  // Standings, rankings — longer TTL
  if (toolName.includes('standings') || toolName.includes('rankings') || toolName.includes('leaders')) {
    return 30 * 60_000; // 30 min
  }
  // Broadcast stats, head to head — longest TTL
  if (toolName.includes('broadcast') || toolName.includes('head_to_head')) {
    return 15 * 60_000; // 15 min
  }
  // Default
  return 2 * 60_000; // 2 min
}
