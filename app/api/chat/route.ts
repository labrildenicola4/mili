import { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { handleMiliChat, FREE_DAILY_LIMIT } from '../../../src/api/chat-handler';
import { registerToolHandlers } from '../../../src/lib/tools';
import { createSupabaseHandlers } from '../../../src/lib/supabase-handlers';
import {
  withSecurityHeaders, withCorsHeaders, validateOrigin,
  handlePreflight, validateRequest, safeErrorResponse, logSecurityEvent,
} from '../../../src/lib/security-headers';

// Initialize Supabase + register tool handlers once
let initialized = false;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let supabase: ReturnType<typeof createClient<any>>;

function ensureInit() {
  if (initialized) return;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const geminiKey = process.env.GOOGLE_AI_API_KEY;

  // Validate ALL required env vars at startup
  const missing: string[] = [];
  if (!supabaseUrl) missing.push('NEXT_PUBLIC_SUPABASE_URL');
  if (!supabaseServiceKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!geminiKey) missing.push('GOOGLE_AI_API_KEY');

  if (missing.length > 0) {
    // Log which vars are missing server-side, but never expose names to client
    console.error(`[INIT] Missing required environment variables: ${missing.join(', ')}`);
    throw new Error('Server is not fully configured.');
  }

  supabase = createClient(supabaseUrl!, supabaseServiceKey!);
  registerToolHandlers(createSupabaseHandlers(supabase));
  initialized = true;
  console.log('[Mili] Initialized successfully');
}

// Handle CORS preflight
export async function OPTIONS() {
  return handlePreflight();
}

export async function POST(req: NextRequest) {
  // CORS validation
  const corsBlock = validateOrigin(req);
  if (corsBlock) return corsBlock;

  // Request validation (content-type, body size)
  const reqBlock = validateRequest(req, 'POST');
  if (reqBlock) return reqBlock;

  try {
    ensureInit();
  } catch (error) {
    return safeErrorResponse(error, 'chat-init');
  }

  // Authenticate via Bearer token
  const authHeader = req.headers.get('authorization');
  const token = authHeader?.replace('Bearer ', '');

  let userId: string;
  let tier: 'free' | 'pro';
  let dailyCount: number;

  if (!token) {
    // No auth — treat as anonymous free-tier user
    // Use forwarded IP with fallback, hashed for privacy
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    userId = `anon-${simpleHash(ip)}`;
    tier = 'free';
    dailyCount = 0;
  } else {
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser(token);

      if (authError || !user) {
        logSecurityEvent('auth_failed', { error: authError?.message });
        return withCorsHeaders(withSecurityHeaders(
          new Response(JSON.stringify({ error: 'Unauthorized' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          }),
        ));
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
    } catch (error) {
      return safeErrorResponse(error, 'chat-auth');
    }
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return withCorsHeaders(withSecurityHeaders(
      new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
    ));
  }

  const response = handleMiliChat(body, {
    userId,
    tier,
    dailyCount,
    // Covers what the query log misses: anonymous users and failed answers.
    // Counts only, so no user id or question text reaches the server log.
    onUsage: (usage, outcome) => {
      console.log('[Mili] usage', JSON.stringify({ tier, outcome, ...usage }));
    },
    onQueryComplete: async (data) => {
      // Only log for authenticated users
      if (token) {
        // supabase-js reports failures in the result, it does not throw —
        // a try/catch alone would let every failed insert pass silently
        try {
          const { error: insertError } = await supabase.from('chat_queries').insert({
            user_id: data.userId,
            query_text: data.queryText,
            response_text: data.responseText,
            tools_used: data.toolsUsed,
            model: data.usage.model,
            gemini_calls: data.usage.calls,
            token_count_input: data.usage.inputTokens,
            token_count_cached: data.usage.cachedTokens,
            token_count_output: data.usage.outputTokens,
          });
          if (insertError) console.error('[Mili] Failed to log query:', insertError.message);
        } catch (logError) {
          console.error('[Mili] Failed to log query:', logError);
        }
      }
    },
  });

  // Add security + CORS headers to the streaming response
  return withCorsHeaders(withSecurityHeaders(response));
}

/** Simple non-cryptographic hash for anonymous user IDs (privacy-preserving) */
function simpleHash(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  return Math.abs(hash).toString(36);
}
