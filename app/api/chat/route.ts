import { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { handleMiliChat, FREE_DAILY_LIMIT } from '../../../src/api/chat-handler';
import { registerToolHandlers } from '../../../src/lib/tools';
import { createSupabaseHandlers } from '../../../src/lib/supabase-handlers';

// Initialize Supabase + register tool handlers once
let initialized = false;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let supabase: ReturnType<typeof createClient<any>>;

function ensureInit() {
  if (initialized) return;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  console.log('[Mili] Init check — URL exists:', !!supabaseUrl, '| Key exists:', !!supabaseServiceKey);

  if (!supabaseUrl || !supabaseServiceKey) {
    throw new Error(`Missing env vars: URL=${!!supabaseUrl}, KEY=${!!supabaseServiceKey}`);
  }

  supabase = createClient(supabaseUrl, supabaseServiceKey);
  registerToolHandlers(createSupabaseHandlers(supabase));
  initialized = true;
  console.log('[Mili] Initialized successfully');
}

export async function POST(req: NextRequest) {
  try {
    ensureInit();
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unknown error';
    console.error('[Mili] Init failed:', msg);
    return new Response(
      JSON.stringify({ error: `Server not configured. ${msg}` }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // Authenticate via Bearer token
  const authHeader = req.headers.get('authorization');
  const token = authHeader?.replace('Bearer ', '');

  let userId: string;
  let tier: 'free' | 'pro';
  let dailyCount: number;

  if (!token) {
    // No auth — treat as anonymous free-tier user
    userId = 'anon-' + req.ip || 'anon-unknown';
    tier = 'free';
    dailyCount = 0;
  } else {
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      );
    }

    userId = user.id;

    // Get subscription tier
    const { data: profile } = await supabase
      .from('profiles')
      .select('subscription_tier')
      .eq('id', user.id)
      .single();

    tier = profile?.subscription_tier === 'pro' ? 'pro' : 'free';

    // Get today's usage count
    const { data: countResult } = await supabase.rpc('get_daily_query_count', { p_user_id: user.id });
    dailyCount = countResult ?? 0;
  }

  const body = await req.json();

  const response = handleMiliChat(body, {
    userId,
    tier,
    dailyCount,
    onQueryComplete: async (data) => {
      // Only log for authenticated users
      if (token) {
        await supabase.from('chat_queries').insert({
          user_id: data.userId,
          query_text: data.queryText,
          response_text: data.responseText,
          tools_used: data.toolsUsed,
        });
      }
    },
  });

  return response;
}
