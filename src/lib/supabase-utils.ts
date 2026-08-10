// Supabase query utilities.
//
// PostgREST caps every response at 1,000 rows by default. Any "fetch all
// games for a sport" query silently truncates once a table grows past that —
// which happened: NCAAB (2,706 final games) and MLB (2,357) were being read
// as their oldest 1,000 rows. Use fetchAllRows for any query whose result
// set can exceed the cap.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type QueryBuilder = any;

const PAGE_SIZE = 1000;

/**
 * Fetch every row matching a query, paginating past PostgREST's row cap.
 *
 * `build` receives a fresh `.from(table).select(columns)` builder and must
 * return it with filters and ORDER BY applied. A deterministic order matters:
 * pagination without one can skip or duplicate rows between pages.
 *
 * Returns `{ data, error }` like a plain query so call sites migrate 1:1.
 */
export async function fetchAllRows<T = Record<string, unknown>>(
  supabase: SupabaseClient,
  table: string,
  columns: string,
  build: (query: QueryBuilder) => QueryBuilder,
): Promise<{ data: T[] | null; error: { message: string } | null }> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const query = build(supabase.from(table).select(columns))
      .range(offset, offset + PAGE_SIZE - 1);
    const { data, error } = await query;
    if (error) return { data: null, error };
    if (!data || data.length === 0) break;
    rows.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
  }
  return { data: rows, error: null };
}
