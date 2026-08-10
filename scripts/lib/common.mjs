// Shared helpers for Mili maintenance scripts.
// No secrets are ever logged; all external calls are to free, keyless APIs
// (ESPN scoreboard, MLB Stats API) or the project's own Supabase.

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createClient } from '@supabase/supabase-js';

/** Load KEY=VALUE pairs from the nearest .env.local/.env walking up from cwd.
 *  Existing process.env values always win. Values are never logged. */
export async function loadEnvFallback() {
  let dir = process.cwd();
  for (let depth = 0; depth < 8; depth += 1) {
    for (const filename of ['.env.local', '.env']) {
      const filePath = path.join(dir, filename);
      if (!existsSync(filePath)) continue;
      const content = await readFile(filePath, 'utf8');
      for (const rawLine of content.split('\n')) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).replace(/^export\s+/, '').trim();
        let value = line.slice(eq + 1).trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
          value = value.slice(1, -1);
        }
        if (key && !(key in process.env)) process.env[key] = value;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
}

/** Supabase client from env (service role; scripts run locally only). */
export async function createSupabaseFromEnv() {
  await loadEnvFallback();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (env or .env.local).');
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** GET JSON with retry/backoff. Throws after `attempts` failures. */
export async function fetchJson(url, { attempts = 3, timeoutMs = 20000 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(500 * attempt);
    }
  }
  throw lastError;
}

/** Fetch every matching row, paginating past PostgREST's 1000-row cap.
 *  `build` receives a query builder and must return it with filters/order applied. */
export async function fetchAllRows(supabase, table, columns, build, pageSize = 1000) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    let query = supabase.from(table).select(columns);
    query = build(query).range(offset, offset + pageSize - 1);
    const { data, error } = await query;
    if (error) throw new Error(`Supabase query failed for ${table}: ${error.message}`);
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
  }
  return rows;
}

/** Upsert in chunks; returns number of rows sent. */
export async function upsertChunks(supabase, table, rows, onConflict, chunkSize = 500) {
  let sent = 0;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase.from(table).upsert(chunk, { onConflict });
    if (error) throw new Error(`Upsert into ${table} failed: ${error.message}`);
    sent += chunk.length;
  }
  return sent;
}
