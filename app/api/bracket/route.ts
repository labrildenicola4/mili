import { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getMarchMadnessBracket } from '../../../src/lib/march-madness';
import { buildTournamentProfiles } from '../../../src/lib/tournament-profile';

let supabase: ReturnType<typeof createClient> | null = null;

function getSupabase() {
  if (supabase) return supabase;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing Supabase env vars');
  supabase = createClient(url, key);
  return supabase;
}

export async function GET(_req: NextRequest) {
  try {
    const sb = getSupabase();

    // Fetch bracket data and tournament profiles in parallel
    const [bracket, profiles] = await Promise.all([
      getMarchMadnessBracket(sb),
      buildTournamentProfiles(sb),
    ]);

    return Response.json({ bracket, profiles });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unknown error';
    return Response.json({ error: msg }, { status: 500 });
  }
}
