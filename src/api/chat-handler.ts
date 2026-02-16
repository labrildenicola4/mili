// Mili chat handler - the host app wraps this in its own API route
// This handles the Gemini function-calling loop and SSE streaming

import { getGeminiClient, getSystemPrompt, GEMINI_MODEL, MAX_TOOL_ITERATIONS } from '../lib/gemini';
import { TOOL_DECLARATIONS, executeToolCall } from '../lib/tools';
import { TOOL_DISPLAY_NAMES } from '../types';
import type { Content, Part } from '@google/genai';

export const FREE_DAILY_LIMIT = 5;

interface ChatRequest {
  message: string;
  history?: Array<{ role: string; content: string }>;
}

interface ChatContext {
  userId: string;
  tier: 'free' | 'pro';
  dailyCount: number;
  /** Called after successful query to log it */
  onQueryComplete?: (data: {
    userId: string;
    queryText: string;
    responseText: string;
    toolsUsed: string[];
  }) => Promise<void>;
}

/**
 * Handle a Mili chat request. Returns a streaming Response with SSE events.
 * The host app is responsible for auth, rate limit checking, and logging.
 *
 * Usage in host app:
 *   import { handleMiliChat } from '@ball-knowledge/mili';
 *
 *   export async function POST(request: Request) {
 *     // ... auth, rate limit checks ...
 *     return handleMiliChat(await request.json(), { userId, tier, dailyCount, onQueryComplete });
 *   }
 */
export function handleMiliChat(
  body: ChatRequest,
  context: ChatContext,
): Response {
  const encoder = new TextEncoder();

  function sseEvent(data: Record<string, unknown>): Uint8Array {
    return encoder.encode(`data: ${JSON.stringify(data)}\n\n`);
  }

  // Rate limit check
  if (context.tier === 'free' && context.dailyCount >= FREE_DAILY_LIMIT) {
    return new Response(
      JSON.stringify({
        error: 'rate_limited',
        count: context.dailyCount,
        limit: FREE_DAILY_LIMIT,
        message: `You've used all ${FREE_DAILY_LIMIT} free questions today. Upgrade to Pro for unlimited access.`,
      }),
      { status: 429, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const { message, history = [] } = body;

  if (!message || typeof message !== 'string' || message.trim().length === 0) {
    return new Response(
      JSON.stringify({ error: 'Message is required' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // Build Gemini contents from conversation history
  const contents: Content[] = [];
  for (const msg of history) {
    if (msg.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: msg.content }] });
    } else if (msg.role === 'assistant') {
      contents.push({ role: 'model', parts: [{ text: msg.content }] });
    }
  }
  contents.push({ role: 'user', parts: [{ text: message }] });

  const stream = new ReadableStream({
    async start(controller) {
      try {
        const ai = getGeminiClient();
        const toolsUsed: string[] = [];
        let fullResponse = '';
        let currentContents = [...contents];
        let iterations = 0;

        while (iterations < MAX_TOOL_ITERATIONS) {
          iterations++;

          const response = await ai.models.generateContentStream({
            model: GEMINI_MODEL,
            contents: currentContents,
            config: {
              systemInstruction: getSystemPrompt(),
              tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
            },
          });

          let hasFunctionCalls = false;
          const functionCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
          const modelParts: Part[] = [];

          for await (const chunk of response) {
            const parts = chunk.candidates?.[0]?.content?.parts || [];

            for (const part of parts) {
              if (part.functionCall) {
                hasFunctionCalls = true;
                functionCalls.push({
                  name: part.functionCall.name!,
                  args: (part.functionCall.args as Record<string, unknown>) || {},
                });
                modelParts.push(part);
              }

              if (part.text) {
                fullResponse += part.text;
                modelParts.push(part);
                controller.enqueue(sseEvent({ type: 'text', content: part.text }));
              }
            }
          }

          if (!hasFunctionCalls) break;

          // Execute all function calls
          const functionResponseParts: Part[] = [];

          for (const fc of functionCalls) {
            const displayName = TOOL_DISPLAY_NAMES[fc.name] || fc.name;
            controller.enqueue(sseEvent({ type: 'tool_call', name: fc.name, displayName }));

            toolsUsed.push(fc.name);
            const result = await executeToolCall(fc.name, fc.args);

            controller.enqueue(sseEvent({ type: 'tool_result', name: fc.name }));

            functionResponseParts.push({
              functionResponse: { name: fc.name, response: result },
            });
          }

          currentContents.push({ role: 'model', parts: modelParts });
          currentContents.push({ role: 'user', parts: functionResponseParts });
        }

        // Log the query via host app callback
        if (context.onQueryComplete) {
          try {
            await context.onQueryComplete({
              userId: context.userId,
              queryText: message.substring(0, 2000),
              responseText: fullResponse.substring(0, 10000),
              toolsUsed,
            });
          } catch (logError) {
            console.error('Mili: Failed to log query:', logError);
          }
        }

        controller.enqueue(sseEvent({ type: 'done' }));
        controller.close();
      } catch (error) {
        console.error('Mili chat stream error:', error);
        controller.enqueue(sseEvent({ type: 'error', message: 'Something went wrong. Please try again.' }));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Connection': 'keep-alive',
    },
  });
}
