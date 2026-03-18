import { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { handleMiliChat } from '../../../src/api/chat-handler';
import { registerToolHandlers } from '../../../src/lib/tools';
import { createSupabaseHandlers } from '../../../src/lib/supabase-handlers';

// Initialize Supabase + register tool handlers once
let initialized = false;

function ensureInit() {
  if (initialized) return;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  console.log('[Mili] Init check — URL exists:', !!supabaseUrl, '| Key exists:', !!supabaseServiceKey);

  if (!supabaseUrl || !supabaseServiceKey) {
    throw new Error(`Missing env vars: URL=${!!supabaseUrl}, KEY=${!!supabaseServiceKey}`);
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);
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

  const body = await req.json();

  const response = handleMiliChat(body, {
    userId: 'test-user-001',
    tier: 'pro',
    dailyCount: 0,
  });

  return response;
}
