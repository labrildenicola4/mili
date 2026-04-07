import { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { FREE_DAILY_LIMIT } from '../../../../src/api/chat-handler';
import {
  withSecurityHeaders, withCorsHeaders, validateOrigin,
  handlePreflight, safeErrorResponse, secureJsonResponse, logSecurityEvent,
} from '../../../../src/lib/security-headers';

export async function OPTIONS() {
  return handlePreflight();
}

export async function GET(req: NextRequest) {
  // CORS validation
  const corsBlock = validateOrigin(req);
  if (corsBlock) return corsBlock;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !supabaseServiceKey) {
    return withCorsHeaders(safeErrorResponse(new Error('Server is not fully configured.'), 'usage-init'));
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  // Extract user from auth header
  const authHeader = req.headers.get('authorization');
  const token = authHeader?.replace('Bearer ', '');

  if (!token) {
    // Unauthenticated — return free-tier defaults
    return withCorsHeaders(secureJsonResponse({
      count: 0,
      limit: FREE_DAILY_LIMIT,
      tier: 'free' as const,
    }));
  }

  try {
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      logSecurityEvent('auth_failed', { route: 'usage', error: authError?.message });
      return withCorsHeaders(secureJsonResponse({ error: 'Unauthorized' }, { status: 401 }));
    }

    // Get subscription tier from profile
    const { data: profile } = await supabase
      .from('profiles')
      .select('subscription_tier')
      .eq('id', user.id)
      .single();

    const tier = (profile?.subscription_tier === 'pro' ? 'pro' : 'free') as 'free' | 'pro';

    // Get today's query count
    const { data: countResult } = await supabase.rpc('get_daily_query_count', { p_user_id: user.id });
    const count = countResult ?? 0;

    const limit = tier === 'pro' ? Infinity : FREE_DAILY_LIMIT;

    return withCorsHeaders(secureJsonResponse({ count, limit, tier }));
  } catch (error) {
    return withCorsHeaders(safeErrorResponse(error, 'usage'));
  }
}
